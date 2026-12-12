//! 本地推理服务的生命周期管理。
//!
//! 桌面端内置 llama-server：启动应用时在后台拉起，退出时确保回收。
//! 全程不弹窗、不写开机自启，端口由系统分配，占用就换一个。

use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, RunEvent};

#[cfg(windows)]
mod job {
    //! 把子进程放进 Job Object，父进程一死它立刻被杀。
    //!
    //! 正常退出时我们自己会 kill 一遍，这里兜底：
    //! 应用崩溃或被强杀时，不给推理服务留下占着 1GB 内存的孤儿进程。

    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    /// Job Object 句柄。析构时关闭，绑定的进程随之被杀。
    pub struct Job(HANDLE);

    // 句柄本身是线程安全的：所有操作都在锁内完成，
    // 这里只是让 Tauri 的状态要求满足。
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn new() -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const std::ffi::c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 {
                    CloseHandle(handle);
                    return None;
                }
                Some(Self(handle))
            }
        }

        /// 把指定进程收进这个 Job。
        pub fn adopt(&self, pid: u32) -> bool {
            unsafe {
                let process = OpenProcess(PROCESS_TERMINATE | PROCESS_SET_QUOTA, 0, pid);
                if process.is_null() {
                    return false;
                }
                let ok = AssignProcessToJobObject(self.0, process);
                CloseHandle(process);
                ok != 0
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

/// 推理服务当前到哪一步了。
///
/// 以前只有"在加载"和"好了"两种状态，加载到哪儿、还差多久都不知道，
/// 界面上的提示还会自己消失。现在把真实阶段报出去，界面照着说。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// 还没起
    Idle,
    /// 正在拉起推理服务进程
    Starting,
    /// 服务起来了，正在把模型读进内存
    Loading,
    /// 就绪
    Ready,
    /// 推理服务的文件不在
    Missing,
    /// 起不来
    Failed,
}

/// 推理服务当前的状态。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InferenceStatus {
    /// 是否已经就绪，可以接受请求
    pub ready: bool,
    /// 服务实际监听的地址，前端用它拼请求 URL
    pub endpoint: Option<String>,
    /// 失败原因，就绪前会持续更新
    pub error: Option<String>,
    /// 日志文件位置
    pub log_path: Option<String>,
    /// 现在到哪一步了
    pub phase: Phase,
    /// 一句话说明正在干什么，给界面直接显示
    pub detail: Option<String>,
}

/// 托管中的推理服务进程。
pub struct Inference {
    child: Mutex<Option<Child>>,
    status: Mutex<InferenceStatus>,
    /// 正在启动中。
    ///
    /// 启动放到后台线程之后，子进程要等就绪才写回 child，
    /// 这中间再调一次启动就会起第二个服务 —— 用这个标记挡住。
    starting: Mutex<bool>,
    /// 兜底回收：应用崩溃或被强杀时，推理服务跟着一起死
    #[cfg(windows)]
    job: Option<job::Job>,
}

impl Inference {
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
            status: Mutex::new(InferenceStatus {
                ready: false,
                endpoint: None,
                error: None,
                log_path: None,
                phase: Phase::Idle,
                detail: None,
            }),
            starting: Mutex::new(false),
            #[cfg(windows)]
            job: job::Job::new(),
        }
    }

    /// 记下当前阶段。界面照着这个显示，别再显示一句没头没尾的"加载中"。
    fn set_phase(&self, phase: Phase, detail: Option<&str>) {
        let mut status = self.status.lock().unwrap();
        status.phase = phase;
        status.detail = detail.map(|s| s.to_string());
    }

    fn set_error(&self, message: String) {
        let mut status = self.status.lock().unwrap();
        status.ready = false;
        status.endpoint = None;
        status.error = Some(message);
        status.phase = Phase::Failed;
        status.detail = None;
    }

    /// 文件不在：这不是"起不来"，是"还没准备好"（比如模型还没下载）。
    fn set_missing(&self, message: &str) {
        let mut status = self.status.lock().unwrap();
        status.ready = false;
        status.endpoint = None;
        status.error = Some(message.to_string());
        status.phase = Phase::Missing;
        status.detail = None;
    }
}

/// 让操作系统分配一个空闲端口。
///
/// 端口不写死：先向系统要一个空闲号，绑定成功就立刻释放，
/// 交给 llama-server 去占。中间存在极短的竞态窗口，
/// 真撞上了就换一个端口重来。
fn pick_port() -> std::io::Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    Ok(listener.local_addr()?.port())
}

/// 推理服务需要的文件在哪儿。
///
/// 按顺序找，第一个齐备的目录胜出：
/// 1. 应用数据目录下的 resources —— 用户下载的那份（小包走这条）
/// 2. 打包资源目录下的 inference —— 完整包随包安装的那份
/// 3. 开发时回退到仓库内的原始目录，方便本地调试
///
/// 三样东西（llama-server.exe、模型权重、mmproj）必须在同一个目录里：
/// 拉起进程时路径是拼出来的，`current_dir` 也指着这个目录。
/// 下载来的资源是平铺的，所以运行库与权重落在一处。
fn resource_dir(app: &AppHandle) -> Option<PathBuf> {
    if let Some(dir) = crate::resources::Resources::dir(app) {
        if dir.join("llama-server.exe").exists() {
            return Some(dir);
        }
    }
    if let Ok(dir) = app.path().resource_dir() {
        let candidate = dir.join("inference");
        if candidate.join("llama-server.exe").exists() {
            return Some(candidate);
        }
    }
    let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("..");
    let candidate = repo.join("apps/desktop/src-tauri/resources/inference");
    if candidate.join("llama-server.exe").exists() {
        return Some(candidate);
    }
    None
}

/// 日志写到应用数据目录，出问题时有据可查。
fn log_dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = app
        .path()
        .app_log_dir()
        .ok()
        .map(|d| d.join("inference"))
        .or_else(|| {
            std::env::var("LOCALAPPDATA")
                .ok()
                .map(|d| PathBuf::from(d).join("com.secret-tangyuan.inkdown.desktop").join("logs").join("inference"))
        })?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

/// 拉起推理服务，等到它能应答为止。
fn spawn_server(app: &AppHandle, inference: &Inference) {
    let Some(dir) = resource_dir(app) else {
        // 不是故障：模型还没下载。界面照着说，用户知道下一步该做什么
        inference.set_missing("模型还没下载");
        return;
    };
    let Some(logs) = log_dir(app) else {
        inference.set_error("日志目录不可写".into());
        return;
    };

    let exe = dir.join("llama-server.exe");
    let model = dir.join("vlm-v2-q4.gguf");
    let mmproj = dir.join("mmproj-Qwen3.5-0.8B-Q8_0.gguf");
    let log_path = logs.join("llama-server.log");
    let stdout_path = logs.join("llama-server.out.log");
    let stderr_path = logs.join("llama-server.err.log");

    let Ok(out_file) = std::fs::File::create(&stdout_path) else {
        inference.set_error("日志文件不可写".into());
        return;
    };
    let Ok(err_file) = std::fs::File::create(&stderr_path) else {
        inference.set_error("日志文件不可写".into());
        return;
    };
    let Ok(err_clone) = err_file.try_clone() else {
        inference.set_error("日志文件不可写".into());
        return;
    };
    let Ok(out_clone) = out_file.try_clone() else {
        inference.set_error("日志文件不可写".into());
        return;
    };

    // 端口被占用是常事：换一个再试
    inference.set_phase(Phase::Starting, Some("正在启动本地推理服务"));
    let mut last_error = String::from("推理服务启动失败");
    for _ in 0..8 {
        let Ok(port) = pick_port() else {
            inference.set_error("没有可用端口".into());
            return;
        };

        let mut cmd = Command::new(&exe);
        cmd.arg("-m")
            .arg(&model)
            .arg("--mmproj")
            .arg(&mmproj)
            .arg("--host")
            .arg("127.0.0.1")
            .arg("--port")
            .arg(port.to_string())
            .arg("-ngl")
            .arg("0")
            .arg("-c")
            .arg("4096")
            .arg("--no-webui")
            .arg("--log-file")
            .arg(&log_path)
            .current_dir(&dir)
            .stdin(Stdio::null())
            .stdout(Stdio::from(out_clone.try_clone().unwrap()))
            .stderr(Stdio::from(err_clone.try_clone().unwrap()));

        // Windows 上不弹控制台窗口
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                inference.set_error(format!("推理服务启动失败：{e}"));
                return;
            }
        };

        let endpoint = format!("http://127.0.0.1:{port}");
        match wait_ready(&mut child, &endpoint, Duration::from_secs(120), inference) {
            Ok(()) => {
                #[cfg(windows)]
                if let Some(job) = &inference.job {
                    job.adopt(child.id());
                }
                *inference.child.lock().unwrap() = Some(child);
                let mut status = inference.status.lock().unwrap();
                status.ready = true;
                status.endpoint = Some(endpoint);
                status.error = None;
                status.log_path = Some(log_path.to_string_lossy().to_string());
                status.phase = Phase::Ready;
                status.detail = None;
                return;
            }
            Err(reason) => {
                let _ = child.kill();
                let _ = child.wait();
                last_error = reason;
                if last_error.contains("端口") {
                    continue;
                }
                break;
            }
        }
    }

    inference.set_error(last_error);
}

/// 服务现在是什么状态。
enum Health {
    /// 好了，能接请求
    Ready,
    /// 服务在跑，模型还在读进内存
    Loading,
    /// 连不上
    Unknown,
}

/// 轮询服务，直到它能应答。
///
/// 服务起来但模型还没读完时，它会回 503 —— 这时候要如实告诉界面
/// "还在载入模型"，而不是干等着让人以为卡死了。
fn wait_ready(
    child: &mut Child,
    endpoint: &str,
    timeout: Duration,
    inference: &Inference,
) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(status)) => {
                return Err(format!("推理服务已退出（{status}），可能是端口被占用"));
            }
            Ok(None) => {}
            Err(e) => return Err(format!("无法查询推理服务状态：{e}")),
        }
        match probe(endpoint) {
            Health::Ready => return Ok(()),
            Health::Loading => inference.set_phase(Phase::Loading, Some("正在把模型读进内存")),
            Health::Unknown => {}
        }
        std::thread::sleep(Duration::from_millis(400));
    }
    Err("推理服务加载超时".into())
}

/// 问服务一句 health，答得上就算就绪。
fn probe(endpoint: &str) -> Health {
    let addr = endpoint.trim_start_matches("http://");
    let Ok(mut stream) = std::net::TcpStream::connect(addr) else {
        return Health::Unknown;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let req = format!("GET /health HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return Health::Unknown;
    }
    let mut buf = String::new();
    let _ = stream.read_to_string(&mut buf);
    if buf.contains("200 OK") {
        Health::Ready
    } else if buf.contains("503") {
        // 服务在，模型还在读
        Health::Loading
    } else {
        Health::Unknown
    }
}

/// 结束推理服务，确保不留残余进程。
fn shutdown(child: &mut Option<Child>) {
    if let Some(mut c) = child.take() {
        let _ = c.kill();
        // 等它真的退出，显存与内存才会还回去
        let _ = c.wait();
    }
}

/// 暴露给前端：现在能不能用推理服务。
#[tauri::command]
pub fn inference_status(inference: tauri::State<'_, Inference>) -> InferenceStatus {
    inference.status.lock().unwrap().clone()
}

/// 暴露给前端：启动推理服务。
///
/// 幂等：已经在跑就直接返回当前状态。
///
/// 启动是慢活（模型有几百 MB），不能占住调用线程 ——
/// 这里起个后台线程跑，立刻把当前状态返回给前端，
/// 前端轮询 `inference_status` 看真实进度（阶段、原因）。
#[tauri::command]
pub fn inference_start(app: AppHandle, inference: tauri::State<'_, Inference>) -> InferenceStatus {
    {
        let status = inference.status.lock().unwrap();
        if status.ready {
            return status.clone();
        }
    }
    // 已经在起了就别再起一个：子进程要等就绪才写回 child，
    // 这中间 child 还是空的，光看它挡不住第二次启动。
    {
        let mut starting = inference.starting.lock().unwrap();
        if *starting {
            return inference.status.lock().unwrap().clone();
        }
        *starting = true;
    }
    let worker = app.clone();
    std::thread::spawn(move || {
        let state = worker.state::<Inference>();
        spawn_server(&worker, &state);
        *state.starting.lock().unwrap() = false;
    });
    inference.status.lock().unwrap().clone()
}

/// 暴露给前端：停掉推理服务。
#[tauri::command]
pub fn inference_stop(inference: tauri::State<'_, Inference>) {
    let mut guard = inference.child.lock().unwrap();
    shutdown(&mut guard);
    let mut status = inference.status.lock().unwrap();
    status.ready = false;
    status.endpoint = None;
}

pub fn run(app: tauri::App) {
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // 退出前必须回收推理服务，否则会留下占着内存的孤儿进程
            let state = handle.state::<Inference>();
            let mut guard = state.child.lock().unwrap();
            shutdown(&mut guard);
        }
    });
}

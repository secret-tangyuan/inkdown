//! 运行时资源的下载、校验与清理。
//!
//! 安装包只带应用本体；模型权重与 llama 运行库在第一次使用时从网络取。
//! 资源落在应用数据目录（安装目录可能只读，装完就动不了）。
//!
//! 清单是一份 `resources.json`，从"资源地址"下载，形状是：
//!
//! ```json
//! { "version": "2026-12-07",
//!   "files": [
//!     { "name": "llama-win-x64.zip", "size": 35685984, "sha256": "…",
//!       "unzip": true, "platforms": ["desktop"], "bundled": "llama-server.exe" },
//!     { "name": "vlm-v2-q4.gguf", "size": 534701792, "sha256": "…",
//!       "bundled": "vlm-v2-q4.gguf" } ] }
//! ```
//!
//! - `unzip`：这是压缩包，下完就地解开（解完压缩包本身删掉，留一个标记文件）。
//! - `platforms`：这个文件哪些平台要；缺省就是都要。
//!   安卓端的运行库随 APK 内置，用不上桌面端的运行库压缩包。
//! - `bundled`：完整安装包里已经有这个文件，字段值是它在安装目录里的文件名。
//!   完整包的用户不用下载，界面上也不该说"还没下载"。
//!
//! 所有文件平铺在资源根目录里：推理服务要求运行库与模型权重在同一个目录，
//! 摊平就不用管谁是谁。
//!
//! 地址拼法是"基址 + 文件名"，所以基址可以换成任何服务器。

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use zip::ZipArchive;

/// 清单里的一个文件。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceFile {
    /// 文件名，也是下载地址的最后一段
    pub name: String,
    /// 字节数
    pub size: u64,
    /// 十六进制 sha256
    pub sha256: String,
    /// 是压缩包吗：下完就地解开
    #[serde(default)]
    pub unzip: bool,
    /// 哪些平台要这个文件；缺省就是都要
    #[serde(default)]
    pub platforms: Option<Vec<String>>,
    /// 完整安装包里已经有了，字段值是它在安装目录里的文件名
    #[serde(default)]
    pub bundled: Option<String>,
}

impl ResourceFile {
    /// 这个平台要不要这个文件。
    fn wanted_by(&self, platform: &str) -> bool {
        match &self.platforms {
            Some(list) => list.iter().any(|p| p == platform),
            None => true,
        }
    }
}

/// 资源清单。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceManifest {
    #[serde(default)]
    pub version: String,
    pub files: Vec<ResourceFile>,
}

/// 一个文件的当前状态。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceFileState {
    pub name: String,
    pub size: u64,
    /// 已经在盘上且能用
    pub present: bool,
    /// 已经下载过的字节数（正在下的时候有）
    pub downloaded: u64,
}

/// 资源总状态。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceStatus {
    /// 资源放在哪个目录
    pub dir: String,
    /// 是不是齐了
    pub installed: bool,
    pub files: Vec<ResourceFileState>,
    /// 还缺哪些
    pub missing: Vec<String>,
    /// 正在下载
    pub downloading: bool,
    /// 出错了，原因
    pub error: Option<String>,
}

/// 下载器状态。
pub struct Resources {
    /// 资源目录：应用数据目录下的 resources
    dir: PathBuf,
    /// 完整安装包里的资源目录（没有就是空）
    packaged: Option<PathBuf>,
    /// 当前清单
    manifest: Mutex<Option<ResourceManifest>>,
    /// 状态
    status: Mutex<ResourceStatus>,
    /// 每个文件已经下载了多少字节
    progress: Mutex<HashMap<String, u64>>,
}

/// 清单与状态都用同一把锁，简单点够用。
type Mutex<T> = std::sync::Mutex<T>;

/// 改名之前的老标识符是 `app.inkdown.desktop`，而数据目录是跟着标识符走的
/// （`%LOCALAPPDATA%\{标识符}`）。改了标识符，用户已经下好的六百多兆就留在老目录里，
/// 新目录是空的 —— 应用会以为模型没下过，让人重下一遍。
/// 老目录还在、新目录里还没有对应的东西时，把它们搬过来（同一个盘上是改名，不是复制）。
fn migrate_legacy_data(base: &Path) {
    const LEGACY: &str = "app.inkdown.desktop";
    let Ok(local) = std::env::var("LOCALAPPDATA") else {
        return;
    };
    let legacy = PathBuf::from(local).join(LEGACY);
    if !legacy.exists() {
        return;
    }
    if fs::create_dir_all(base).is_err() {
        return;
    }
    for sub in ["resources", "logs"] {
        let from = legacy.join(sub);
        let to = base.join(sub);
        if from.exists() && !to.exists() {
            let _ = fs::rename(&from, &to);
        }
    }
}

/// 完整安装包里的推理资源目录（没有就是空）。
///
/// 两种布局都要认：
///
/// - MSI 版：资源与可执行文件同级（`resource_dir()`）
/// - 自研安装器（`apps/installer`）：可执行文件在 `app\` 里，
///   推理资源在它的**上一级**（安装目录下的 `inference\`）
///
/// 只认真的有 `llama-server.exe` 的那个目录 —— 光有目录不算。
pub fn packaged_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("inference"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            if let Some(up) = parent.parent() {
                candidates.push(up.join("inference"));
            }
        }
    }
    candidates
        .into_iter()
        .find(|dir| dir.join("llama-server.exe").exists())
}

impl Resources {
    pub fn new(dir: PathBuf, packaged: Option<PathBuf>) -> Self {
        let status = ResourceStatus {
            dir: dir.to_string_lossy().to_string(),
            installed: false,
            files: Vec::new(),
            missing: Vec::new(),
            downloading: false,
            error: None,
        };
        Self {
            dir,
            packaged,
            manifest: Mutex::new(None),
            status: Mutex::new(status),
            progress: Mutex::new(HashMap::new()),
        }
    }

    /// 资源目录：应用本地数据目录下的 resources（本地数据，不跟着漫游）。
    pub fn dir(app: &AppHandle) -> Option<PathBuf> {
        let base = app
            .path()
            .app_local_data_dir()
            .ok()
            .or_else(|| std::env::var("LOCALAPPDATA").ok().map(|d| PathBuf::from(d).join("com.secret-tangyuan.inkdown.desktop")))?;
        migrate_legacy_data(&base);
        Some(base.join("resources"))
    }

    /// 重新算一遍现状：哪些在、哪些缺。
    pub fn refresh(&self) -> ResourceStatus {
        let manifest = self.manifest.lock().unwrap().clone();
        let mut status = self.status.lock().unwrap();
        let Some(manifest) = manifest else {
            // 还没取过清单：不知道要哪些文件，但完整安装包自带的那份是能用的
            status.installed = self.bundled_ready();
            status.files.clear();
            status.missing.clear();
            return status.clone();
        };
        let mut files = Vec::new();
        let mut missing = Vec::new();
        // The full package already carries the runtime library and the
        // weights. The manifest still lists the runtime library as an
        // archive ("llama-win-x64.zip"), but the full package has it
        // unpacked, so that entry counts as present -- otherwise the user
        // is told to download what they already have.
        let bundled = self.bundled_ready();
        for file in manifest.files.iter().filter(|f| f.wanted_by(PLATFORM)) {
            let present = bundled || self.is_present(file);
            if !present {
                missing.push(file.name.clone());
            }
            let downloaded = self
                .progress
                .lock()
                .unwrap()
                .get(&file.name)
                .copied()
                .unwrap_or(if present { file.size } else { 0 });
            files.push(ResourceFileState {
                name: file.name.clone(),
                size: file.size,
                present,
                downloaded,
            });
        }
        status.files = files;
        status.missing = missing;
        status.installed = status.missing.is_empty();
        status.clone()
    }

    /// 一个文件是不是已经在盘上而且能用。
    ///
    /// 压缩包看的是"解开了没有"（标记文件），不是压缩包本身在不在 ——
    /// 解完就把压缩包删了，省得白占三十多兆。
    ///
    /// 完整安装包已经带了的文件也算有：那种包的用户不用下载，
    /// 界面也不该对他说"还没下载"。
    fn is_present(&self, file: &ResourceFile) -> bool {
        if let Some(packaged) = &self.packaged {
            if let Some(name) = &file.bundled {
                if packaged.join(name).exists() {
                    return true;
                }
            }
        }
        if file.unzip {
            // 解开了就算有：标记文件在，或者解出来的文件在
            if self.unpacked_marker(file).exists() {
                return true;
            }
            if let Some(name) = &file.bundled {
                if self.dir.join(name).exists() {
                    return true;
                }
            }
            return false;
        }
        let target = self.dir.join(&file.name);
        target.exists() && fs::metadata(&target).map(|m| m.len() == file.size).unwrap_or(false)
    }

    /// 解压标记：`.unpacked-<文件名>`。
    fn unpacked_marker(&self, file: &ResourceFile) -> PathBuf {
        self.dir.join(format!(".unpacked-{}", file.name))
    }

    /// 完整安装包里的那份是不是齐的。
    ///
    /// 没取过清单时也要给个准话：完整包的用户装完就能用，
    /// 界面不该说"还没下载"。
    fn bundled_ready(&self) -> bool {
        let Some(packaged) = &self.packaged else {
            return false;
        };
        packaged.join("llama-server.exe").exists()
            && packaged.join("vlm-v2-q4.gguf").exists()
            && packaged.join("mmproj-Qwen3.5-0.8B-Q8_0.gguf").exists()
    }
}

/// 这个平台的标识，写在清单里用来筛文件。
const PLATFORM: &str = "desktop";

/// 现在的资源状态。
#[tauri::command]
pub fn resources_status(resources: tauri::State<'_, Resources>) -> ResourceStatus {
    resources.refresh()
}

/// 取一下清单（不下载文件）。
///
/// 界面要说出"要下多少、缺哪些"，得先知道清单里有什么。
/// 清单只有几 KB，比下六百多兆轻得多。
///
/// async 属性：这个命令要等网络，放在线程池里跑 —— 占住主线程的话，
/// 取清单的这几十秒里界面会僵住。
#[tauri::command(async)]
pub fn resources_manifest(app: AppHandle, base_url: String) -> ResourceStatus {
    let inner = app.state::<Resources>();
    let base = base_url.trim_end_matches('/');
    let client = match reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
    {
        Ok(client) => client,
        Err(e) => {
            let mut status = inner.status.lock().unwrap();
            status.error = Some(format!("建不了下载器：{e}"));
            return status.clone();
        }
    };
    let url = format!("{base}/resources.json");
    match client.get(&url).send() {
        Ok(response) if response.status().is_success() => match response.json::<ResourceManifest>() {
            Ok(manifest) => {
                *inner.manifest.lock().unwrap() = Some(manifest);
                let mut status = inner.status.lock().unwrap();
                status.error = None;
                drop(status);
                inner.refresh()
            }
            Err(e) => {
                let mut status = inner.status.lock().unwrap();
                status.error = Some(format!("资源清单读不懂：{e}"));
                status.clone()
            }
        },
        Ok(response) => {
            let mut status = inner.status.lock().unwrap();
            status.error = Some(format!("资源清单取不到：HTTP {}", response.status()));
            status.clone()
        }
        Err(e) => {
            let mut status = inner.status.lock().unwrap();
            status.error = Some(format!("取不到资源清单：{e}"));
            status.clone()
        }
    }
}

/// 下载缺失的资源。
///
/// 立刻返回，下载在后台跑；界面轮询 `resources_status` 看进度。
#[tauri::command]
pub fn resources_download(app: AppHandle, base_url: String) -> ResourceStatus {
    let inner = app.state::<Resources>();
    {
        let mut status = inner.status.lock().unwrap();
        if status.downloading {
            return status.clone();
        }
        status.downloading = true;
        status.error = None;
    }
    let worker = app.clone();
    std::thread::spawn(move || {
        let state = worker.state::<Resources>();
        let result = download_all(&base_url, &state);
        let mut status = state.status.lock().unwrap();
        status.downloading = false;
        if let Err(reason) = result {
            status.error = Some(reason);
        }
        drop(status);
        let _ = state.refresh();
    });
    inner.refresh()
}

/// 删掉下载下来的资源，腾地方。
#[tauri::command]
pub fn resources_delete(resources: tauri::State<'_, Resources>) -> ResourceStatus {
    let dir = resources.dir.clone();
    let _ = fs::remove_dir_all(&dir);
    let mut status = resources.status.lock().unwrap();
    status.error = None;
    drop(status);
    resources.refresh()
}

/// 取清单并把缺的文件都下下来。
fn download_all(base_url: &str, resources: &Resources) -> Result<(), String> {
    let base = base_url.trim_end_matches('/');
    let manifest_url = format!("{base}/resources.json");
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("建不了下载器：{e}"))?;

    let response = client
        .get(&manifest_url)
        .send()
        .map_err(|e| format!("取不到资源清单：{e}"))?;
    if !response.status().is_success() {
        return Err(format!("资源清单取不到：HTTP {}", response.status()));
    }
    let manifest: ResourceManifest = response
        .json()
        .map_err(|e| format!("资源清单读不懂：{e}"))?;
    *resources.manifest.lock().unwrap() = Some(manifest.clone());

    fs::create_dir_all(&resources.dir).map_err(|e| format!("建不了资源目录：{e}"))?;

    for file in manifest.files.iter().filter(|f| f.wanted_by(PLATFORM)) {
        if resources.is_present(file) {
            continue; // 已经有了
        }
        let target = resources.dir.join(&file.name);
        // 解压包解过就不用了；压缩包本体留着当断点续传的底稿
        let marker = resources.unpacked_marker(file);
        if file.unzip && marker.exists() {
            continue;
        }
        download_file(&client, &format!("{base}/{}", file.name), &target, file, resources)?;
        if file.unzip {
            unzip_into(&target, &resources.dir)?;
            // 标记写完才算解开成功：中途断电下次会重下这个包
            fs::write(&marker, file.sha256.as_bytes()).map_err(|e| format!("写不了标记文件：{e}"))?;
            let _ = fs::remove_file(&target);
        }
    }
    Ok(())
}

/// 下载一个文件：断点续传 + 校验 sha256。
fn download_file(
    client: &reqwest::blocking::Client,
    url: &str,
    target: &Path,
    file: &ResourceFile,
    resources: &Resources,
) -> Result<(), String> {
    let part = target.with_extension("part");
    let mut done = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if done > file.size {
        let _ = fs::remove_file(&part);
        done = 0;
    }

    let mut request = client.get(url);
    if done > 0 {
        request = request.header(reqwest::header::RANGE, format!("bytes={done}-"));
    }
    let mut response = request.send().map_err(|e| format!("下载 {url} 失败：{e}"))?;
    if !response.status().is_success() {
        return Err(format!("下载 {url} 失败：HTTP {}", response.status()));
    }
    // 服务端不支持续传时会从头给，这时要把已有的半截丢掉
    if done > 0 && response.status() != reqwest::StatusCode::PARTIAL_CONTENT {
        let _ = fs::remove_file(&part);
        done = 0;
    }

    let mut out = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&part)
        .map_err(|e| format!("写不了 {}：{e}", part.display()))?;
    // 一块一块地写：六百多兆不能整个读进内存
    let mut buffer = vec![0u8; 1 << 18];
    loop {
        let read = response
            .read(&mut buffer)
            .map_err(|e| format!("下载 {url} 中断：{e}"))?;
        if read == 0 {
            break;
        }
        out.write_all(&buffer[..read])
            .map_err(|e| format!("写不了 {}：{e}", part.display()))?;
        done += read as u64;
        resources
            .progress
            .lock()
            .unwrap()
            .insert(file.name.clone(), done);
    }
    out.flush().ok();
    drop(out);

    let actual = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if actual != file.size {
        return Err(format!("{} 大小不对：要 {} 字节，实际 {}", file.name, file.size, actual));
    }
    let digest = sha256_of(&part)?;
    if !digest.eq_ignore_ascii_case(&file.sha256) {
        let _ = fs::remove_file(&part);
        return Err(format!("{} 校验不过，文件可能坏了", file.name));
    }
    fs::rename(&part, target).map_err(|e| format!("改不了文件名：{e}"))?;
    resources.progress.lock().unwrap().remove(&file.name);
    Ok(())
}

/// 算文件的 sha256。
fn sha256_of(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| format!("读不了 {}：{e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 1 << 16];
    loop {
        let read = file.read(&mut buffer).map_err(|e| format!("读不了 {}：{e}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// 解压缩包到目录。
fn unzip_into(archive: &Path, dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("建不了目录 {}：{e}", dir.display()))?;
    let file = fs::File::open(archive).map_err(|e| format!("打不开 {}：{e}", archive.display()))?;
    let mut zip = ZipArchive::new(file).map_err(|e| format!("解不开 {}：{e}", archive.display()))?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| format!("解压出错：{e}"))?;
        let Some(rel) = entry.enclosed_name() else { continue };
        let target = dir.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&target).ok();
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).ok();
        }
        let mut out = fs::File::create(&target).map_err(|e| format!("写不了 {}：{e}", target.display()))?;
        std::io::copy(&mut entry, &mut out).map_err(|e| format!("写不了 {}：{e}", target.display()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str, extra: &str) -> ResourceFile {
        // extra 是逗号后面的字段，没有就整条只有三个必备字段
        let tail = if extra.is_empty() {
            String::new()
        } else {
            format!(",{extra}")
        };
        let json = format!(r#"{{"name":"{name}","size":10,"sha256":"abc"{tail}}}"#);
        serde_json::from_str(&json).expect("清单条目读不懂")
    }

    #[test]
    fn 没写平台的都要_写了平台的按平台筛() {
        let all = file("a.gguf", "");
        assert!(all.wanted_by("desktop"));
        assert!(all.wanted_by("android"));

        let desktop_only = file("llama.zip", r#""platforms":["desktop"]"#);
        assert!(desktop_only.wanted_by("desktop"));
        assert!(!desktop_only.wanted_by("android"));
    }

    #[test]
    fn 清单读得懂_包括解压与内置标记() {
        let manifest: ResourceManifest = serde_json::from_str(
            r#"{"version":"v1","files":[
                {"name":"llama.zip","size":100,"sha256":"a","unzip":true,"platforms":["desktop"],"bundled":"llama-server.exe"},
                {"name":"m.gguf","size":200,"sha256":"b","bundled":"m.gguf"}
            ]}"#,
        )
        .expect("清单读不懂");
        assert_eq!(manifest.version, "v1");
        assert_eq!(manifest.files.len(), 2);
        assert!(manifest.files[0].unzip);
        assert_eq!(manifest.files[0].bundled.as_deref(), Some("llama-server.exe"));
        assert!(!manifest.files[1].unzip);
    }

    #[test]
    fn 完整包里的文件算已经在了() {
        let dir = std::env::temp_dir().join("inkdown-resources-test-packaged");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("llama-server.exe"), b"x").unwrap();

        let resources = Resources::new(dir.join("download"), Some(dir.clone()));
        let bundled = file("llama.zip", r#""unzip":true,"bundled":"llama-server.exe""#);
        assert!(resources.is_present(&bundled));

        // 下载来的那份还没有
        let plain = file("m.gguf", r#""bundled":"m.gguf""#);
        assert!(!resources.is_present(&plain));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn 下好了的文件算在了_解压过压缩包也算() {
        let dir = std::env::temp_dir().join("inkdown-resources-test-download");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let resources = Resources::new(dir.clone(), None);
        let plain = file("m.gguf", "");
        assert!(!resources.is_present(&plain));
        fs::write(dir.join("m.gguf"), b"0123456789").unwrap();
        assert!(resources.is_present(&plain));

        // 压缩包：看的是解开的标记，不是压缩包本身
        let zip = file("llama.zip", r#""unzip":true,"bundled":"llama-server.exe""#);
        assert!(!resources.is_present(&zip));
        fs::write(dir.join(".unpacked-llama.zip"), b"abc").unwrap();
        assert!(resources.is_present(&zip));

        let _ = fs::remove_dir_all(&dir);
    }

    // ---------- 真下载：一个只够用的 HTTP 服务器 ----------

    /// 一个小 HTTP 服务器：够下文件、够续传。
    ///
    /// 返回基址，线程自己收着连接直到进程结束。
    fn serve(routes: Vec<(String, Vec<u8>)>) -> String {
        use std::io::Read as _;
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("绑不上端口");
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut head = [0u8; 1024];
                let n = match stream.read(&mut head) {
                    Ok(n) if n > 0 => n,
                    _ => continue,
                };
                let request = String::from_utf8_lossy(&head[..n]).to_string();
                let path = request
                    .split_whitespace()
                    .nth(1)
                    .unwrap_or("/")
                    .to_string();
                let range = request
                    .lines()
                    .find(|l| l.to_ascii_lowercase().starts_with("range:"))
                    .map(|l| l[6..].trim().to_string());

                let Some((_, body)) = routes.iter().find(|(p, _)| *p == path) else {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    continue;
                };

                // 续传：从请求的字节开始给
                let mut start = 0usize;
                let mut status = "200 OK";
                if let Some(spec) = range {
                    if let Some(rest) = spec.strip_prefix("bytes=") {
                        let begin = rest.split('-').next().unwrap_or("0");
                        start = begin.trim().parse().unwrap_or(0);
                        if start > 0 && start < body.len() {
                            status = "206 Partial Content";
                        } else if start >= body.len() {
                            start = 0;
                        }
                    }
                }
                let chunk = &body[start..];
                let head = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n",
                    chunk.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(chunk);
            }
        });
        format!("http://127.0.0.1:{port}")
    }

    /// 造一个只有一个文件的小 zip。
    fn tiny_zip() -> Vec<u8> {
        let mut buffer = std::io::Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut buffer);
            let options: zip::write::FileOptions<'_, ()> =
                zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Stored);
            writer.start_file("llama-server.exe", options).unwrap();
            use std::io::Write as _;
            writer.write_all(b"fake exe").unwrap();
            writer.finish().unwrap();
        }
        buffer.into_inner()
    }

    #[test]
    fn 清单与文件都下得下来_校验过sha256() {
        let dir = std::env::temp_dir().join("inkdown-resources-test-download2");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let payload = b"hello inkdown".to_vec();
        let digest = {
            let mut h = Sha256::new();
            h.update(&payload);
            h.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>()
        };
        let manifest = format!(
            r#"{{"version":"v1","files":[{{"name":"m.gguf","size":{},"sha256":"{}"}}]}}"#,
            payload.len(),
            digest
        );
        let base = serve(vec![
            ("/resources.json".to_string(), manifest.into_bytes()),
            ("/m.gguf".to_string(), payload.clone()),
        ]);

        let resources = Resources::new(dir.clone(), None);
        download_all(&base, &resources).expect("下载没成功");

        let got = fs::read(dir.join("m.gguf")).expect("文件没落地");
        assert_eq!(got, payload);
        let entry = ResourceFile {
            name: "m.gguf".to_string(),
            size: payload.len() as u64,
            sha256: digest,
            unzip: false,
            platforms: None,
            bundled: None,
        };
        assert!(resources.is_present(&entry));
    }

    #[test]
    fn 断点续传_下半截接着下() {
        let dir = std::env::temp_dir().join("inkdown-resources-test-resume");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let payload = b"0123456789abcdef".to_vec();
        let digest = {
            let mut h = Sha256::new();
            h.update(&payload);
            h.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>()
        };
        let manifest = format!(
            r#"{{"version":"v1","files":[{{"name":"m.gguf","size":{},"sha256":"{}"}}]}}"#,
            payload.len(),
            digest
        );
        let base = serve(vec![
            ("/resources.json".to_string(), manifest.into_bytes()),
            ("/m.gguf".to_string(), payload.clone()),
        ]);

        // 先放半截：续传时应该接着下，而不是从头来
        fs::write(dir.join("m.gguf.part"), &payload[..6]).unwrap();

        let resources = Resources::new(dir.clone(), None);
        download_all(&base, &resources).expect("续传没成功");

        let got = fs::read(dir.join("m.gguf")).expect("文件没落地");
        assert_eq!(got, payload);
    }

    #[test]
    fn 压缩包下完就地解开_压缩包删掉留标记() {
        let dir = std::env::temp_dir().join("inkdown-resources-test-unzip");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let archive = tiny_zip();
        let digest = {
            let mut h = Sha256::new();
            h.update(&archive);
            h.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>()
        };
        let manifest = format!(
            r#"{{"version":"v1","files":[{{"name":"llama-win-x64.zip","size":{},"sha256":"{}","unzip":true}}]}}"#,
            archive.len(),
            digest
        );
        let base = serve(vec![
            ("/resources.json".to_string(), manifest.into_bytes()),
            ("/llama-win-x64.zip".to_string(), archive.clone()),
        ]);

        let resources = Resources::new(dir.clone(), None);
        download_all(&base, &resources).expect("下载没成功");

        // 解出来的文件在
        assert_eq!(fs::read(dir.join("llama-server.exe")).unwrap(), b"fake exe");
        // 压缩包本体删了，不白占地方
        assert!(!dir.join("llama-win-x64.zip").exists());
        // 标记在：下次不会重下
        assert!(dir.join(".unpacked-llama-win-x64.zip").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn 校验不过的文件不算数() {
        let dir = std::env::temp_dir().join("inkdown-resources-test-badhash");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let payload = b"corrupted".to_vec();
        let manifest = format!(
            r#"{{"version":"v1","files":[{{"name":"m.gguf","size":{},"sha256":"{}"}}]}}"#,
            payload.len(),
            "0".repeat(64)
        );
        let base = serve(vec![
            ("/resources.json".to_string(), manifest.into_bytes()),
            ("/m.gguf".to_string(), payload.clone()),
        ]);

        let resources = Resources::new(dir.clone(), None);
        let err = download_all(&base, &resources).expect_err("校验不过却说有成");
        assert!(err.contains("校验"), "错误信息要说清是校验的问题：{err}");
        // 坏文件不留着
        assert!(!dir.join("m.gguf").exists());

        let _ = fs::remove_dir_all(&dir);
    }
}

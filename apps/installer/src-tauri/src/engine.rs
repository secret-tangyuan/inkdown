//! 安装引擎：把安装包里的文件落到安装目录，处理升级时的三种情况，
//! 写注册表与快捷方式，卸载时把该删的删掉。
//!
//! 文件分两类，处理方式不一样：
//!
//! - **程序文件**（`app/` 与 `licenses/` 开头）：包里有什么就装什么。
//!   这些是应用本体，升级必须换新的，不然新版本跑不起来。
//! - **可替换的文件**（模型权重、推理运行库）：用户可能自己换过
//!   （换一个量化版本、换一个 llama 构建），所以按三种情况处理：
//!
//!   | 磁盘上的 | 判定 | 动作 |
//!   | --- | --- | --- |
//!   | 与包里一样 | 没变 | 跳过 |
//!   | 与上次安装时一样 | 用户没改过 | 换成新版的 |
//!   | 与上次安装时不一样 | 用户改过 | **保留**，装完列出来 |
//!
//!   「上次安装时的哈希」记在安装清单里
//!   （%LOCALAPPDATA%\com.secret-tangyuan.inkdown.desktop\install-manifest.json）。
//!   没有清单（从旧版安装器升上来的）就不知道基线，
//!   这时按「改过」处理 —— 宁可不动，也别把用户的东西冲掉。

use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

/// 「应用和功能」里的卸载项
const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\墨落笔";
/// 应用自己的注册表项：记着装到哪儿了
const APP_KEY: &str = r"Software\inkdown\InkDown";
/// 应用数据目录（桌面端 Rust 侧的标识符）：设置、日志、下载的模型
const DATA_DIR_NAME: &str = "com.secret-tangyuan.inkdown.desktop";
/// 安装清单的文件名：记着上次安装时每个文件的哈希
const INSTALL_MANIFEST: &str = "install-manifest.json";
/// 卸载器在安装目录里的名字
pub const UNINSTALLER_NAME: &str = "uninstall-inkdown.exe";

/// CREATE_NO_WINDOW：起子进程时不要给它开控制台窗口。
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// 外壳（NSIS）在控制面板里留的那条卸载项：装完就删掉，
/// 控制面板里只该留「墨落笔」那一条
const SHELL_UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\InkDown Setup";

/// 安装包清单里的一个文件。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PayloadFile {
    /// 相对于安装根的路径，用 / 分隔
    pub path: String,
    /// 字节数
    pub size: u64,
    /// 十六进制 sha256
    pub sha256: String,
}

/// 安装包清单。
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PayloadManifest {
    pub version: String,
    pub files: Vec<PayloadFile>,
}

/// 安装清单：上次安装时每个文件的哈希。
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallManifest {
    pub version: String,
    /// 路径 -> 安装时的哈希
    pub files: BTreeMap<String, String>,
}

/// 一个文件这次会怎么处理。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FileState {
    /// 新的文件
    Added,
    /// 用户没改过，换成新版的
    Updated,
    /// 跟包里的一样，不用动
    Unchanged,
    /// 用户改过，保留不动
    UserModified,
    /// 没在包里的旧文件（这次不删，只是列出来）
    Stale,
    /// 出错了
    Failed,
}

/// 进度事件。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: String,
    pub file: String,
    pub done: usize,
    pub total: usize,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub state: Option<FileState>,
}

/// 安装结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallSummary {
    pub dir: String,
    pub version: String,
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub user_modified: Vec<String>,
    pub failed: Vec<String>,
    pub elapsed_ms: u64,
}

/// 安装器启动时看到的本机情况。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallerInfo {
    pub version: String,
    pub default_dir: String,
    pub payload_path: String,
    pub payload_found: bool,
    /// 安装包总字节数
    pub payload_bytes: u64,
    /// 包里带不带模型权重
    pub has_models: bool,
    /// 已经装过没有
    pub installed: bool,
    /// 已装版本
    pub installed_version: String,
    /// 已装的安装目录
    pub installed_dir: String,
    /// 用户数据目录
    pub data_dir: String,
    /// 能不能连上 WebView2 之外的东西（比如下载模型）
    pub uninstaller: String,
}

fn local_appdata() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

/// 往日志里写一行。
///
/// 静默安装没有界面可报错，出错了只有日志能说明白。
pub fn log_line(message: &str) {
    let path = std::env::temp_dir().join("inkdown-installer.log");
    let line = format!("{} {}\n", chrono_now(), message);
    use std::io::Write as _;
    if let Ok(mut file) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = file.write_all(line.as_bytes());
    }
}

/// 失败标记文件的位置。
///
/// 外层那个 NSIS 引导器拿不到安装器的退出码（NSIS 的 ExecWait 之后的
/// Pop 读到的不是退出码），所以「装成没成」由这个文件说：
/// 安装器成功就把它删掉，失败就写上原因。
pub fn failure_marker_path() -> PathBuf {
    std::env::temp_dir().join("inkdown-install-error.txt")
}

/// 写下失败标记（静默安装失败时用）。
pub fn write_failure_marker(message: &str) {
    let _ = fs::write(failure_marker_path(), message);
}

/// 撤掉失败标记（这次装成功了）。
pub fn clear_failure_marker() {
    let _ = fs::remove_file(failure_marker_path());
}

/// 一个够用的时间戳（不引 chrono：只是给日志行加个前缀）。
fn chrono_now() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("[{now}]")
}

/// 应用数据目录
pub fn data_dir() -> PathBuf {
    local_appdata().join(DATA_DIR_NAME)
}

/// 安装清单的路径
fn install_manifest_path() -> PathBuf {
    data_dir().join(INSTALL_MANIFEST)
}

fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex(&hasher.finalize()))
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// 程序文件：升级时直接换成新版的。
///
/// 判据是路径前缀 —— 应用本体与许可文本归这一类，
/// 模型权重与推理运行库不归（用户可能自己换过）。
fn is_program_file(path: &str) -> bool {
    path.starts_with("app/") || path.starts_with("licenses/")
}

/// 找安装包（payload.zip）。
///
/// 优先用环境变量（开发时与打包脚本都会指过来），
/// 否则找 exe 同目录下的 payload.zip。
pub fn payload_path() -> PathBuf {
    if let Ok(p) = std::env::var("INKDOWN_INSTALLER_PAYLOAD") {
        return PathBuf::from(p);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            return dir.join("payload.zip");
        }
    }
    PathBuf::from("payload.zip")
}

/// 读安装包里的清单。
pub fn read_payload_manifest(zip_path: &Path) -> Result<PayloadManifest, String> {
    let file = fs::File::open(zip_path).map_err(|e| format!("打不开安装包：{e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("安装包坏了：{e}"))?;
    let mut entry = archive
        .by_name("manifest.json")
        .map_err(|_| "安装包里没有清单".to_string())?;
    let mut text = String::new();
    entry
        .read_to_string(&mut text)
        .map_err(|e| format!("读清单失败：{e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("清单读不懂：{e}"))
}

/// 读上次的安装清单。
fn read_install_manifest() -> InstallManifest {
    fs::read_to_string(install_manifest_path())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn write_install_manifest(manifest: &InstallManifest) -> Result<(), String> {
    let path = install_manifest_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("建数据目录失败：{e}"))?;
    }
    let text = serde_json::to_string_pretty(manifest).map_err(|e| format!("清单写不出来：{e}"))?;
    fs::write(&path, text).map_err(|e| format!("写清单失败：{e}"))
}

/// 注册表里已装的版本。
pub fn installed_version() -> Option<String> {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(UNINSTALL_KEY)
        .ok()?;
    key.get_value("DisplayVersion").ok()
}

/// 注册表里记的安装目录。
pub fn installed_dir() -> Option<String> {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(APP_KEY)
        .ok()?;
    key.get_value("").ok()
}

/// 写注册表。
fn write_registry(dir: &Path, version: &str, size_kb: u64) -> Result<(), String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (uninstall, _) = hkcu
        .create_subkey(UNINSTALL_KEY)
        .map_err(|e| format!("写卸载项失败：{e}"))?;
    let exe = dir.join("app").join("inkdown-desktop.exe");
    let _ = uninstall.set_value("DisplayName", &"墨落笔");
    let _ = uninstall.set_value("DisplayVersion", &version);
    let _ = uninstall.set_value("Publisher", &"inkdown");
    let _ = uninstall.set_value(
        "InstallLocation",
        &dir.to_string_lossy().to_string(),
    );
    let _ = uninstall.set_value(
        "DisplayIcon",
        &format!("\"{}\"", exe.to_string_lossy()),
    );
    let _ = uninstall.set_value(
        "UninstallString",
        &format!("\"{}\"", dir.join(UNINSTALLER_NAME).to_string_lossy()),
    );
    let _ = uninstall.set_value("NoModify", &1u32);
    let _ = uninstall.set_value("NoRepair", &1u32);
    let _ = uninstall.set_value("EstimatedSize", &(size_kb as u32));

    let (app, _) = hkcu
        .create_subkey(APP_KEY)
        .map_err(|e| format!("写应用项失败：{e}"))?;
    let _ = app.set_value("", &dir.to_string_lossy().to_string());
    Ok(())
}

/// 删注册表。
fn remove_registry() {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(UNINSTALL_KEY);
    let _ = hkcu.delete_subkey_all(APP_KEY);
}

/// 建开始菜单快捷方式。
///
/// 用 WScript.Shell 建 .lnk：省得为了一个快捷方式去引 COM 的那一套。
fn create_shortcut(dir: &Path) {
    let start_menu = local_appdata().join("Microsoft").join("Windows").join("Start Menu");
    let programs = start_menu.join("Programs");
    if fs::create_dir_all(&programs).is_err() {
        return;
    }
    let link = programs.join("墨落笔.lnk");
    let exe = dir.join("app").join("inkdown-desktop.exe");
    let script = format!(
        "$s=New-Object -ComObject WScript.Shell;\
         $l=$s.CreateShortcut('{}');\
         $l.TargetPath='{}';\
         $l.WorkingDirectory='{}';\
         $l.Save()",
        link.to_string_lossy().replace('\'', "''"),
        exe.to_string_lossy().replace('\'', "''"),
        dir.join("app").to_string_lossy().replace('\'', "''"),
    );
    let mut command = std::process::Command::new("powershell");
    command.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
    // PowerShell is a console program: starting it from this GUI program
    // without this flag flashes a black console window at the user.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = command
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

fn remove_shortcut() {
    let programs = local_appdata()
        .join("Microsoft")
        .join("Windows")
        .join("Start Menu")
        .join("Programs");
    let _ = fs::remove_file(programs.join("墨落笔.lnk"));
}

/// 目录总大小（KB）。
fn dir_size_kb(dir: &Path) -> u64 {
    fn walk(dir: &Path, sum: &mut u64) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, sum);
            } else if let Ok(meta) = entry.metadata() {
                *sum += meta.len();
            }
        }
    }
    let mut sum = 0;
    walk(dir, &mut sum);
    sum / 1024
}

/// 写一个文件：先写临时文件，再改名。
///
/// 直接往目标写，中途失败会留半个文件；改名是原子的，
/// 失败时目标还是原来的样子。
fn write_file_atomic(target: &Path, data: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = target.with_extension("inkdown-tmp");
    {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(data)?;
        file.sync_all()?;
    }
    fs::rename(&tmp, target)?;
    Ok(())
}

/// 装一遍。
///
/// 在后台线程里跑，进度用事件发回界面。
pub fn install(
    app: AppHandle,
    dir: PathBuf,
    overwrite_user_edits: bool,
) -> Result<InstallSummary, String> {
    let started = std::time::Instant::now();
    let zip_path = payload_path();
    log_line(&format!("开始安装：payload={} dir={}", zip_path.display(), dir.display()));
    let manifest = read_payload_manifest(&zip_path)?;
    log_line(&format!(
        "清单读到了：{} 个文件，版本 {}",
        manifest.files.len(),
        manifest.version
    ));
    let base = read_install_manifest();

    let total = manifest.files.len();
    let bytes_total: u64 = manifest.files.iter().map(|f| f.size).sum();

    let file = fs::File::open(&zip_path).map_err(|e| format!("打不开安装包：{e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("安装包坏了：{e}"))?;

    let mut added = 0usize;
    let mut updated = 0usize;
    let mut unchanged = 0usize;
    let mut user_modified: Vec<String> = Vec::new();
    let mut failed: Vec<String> = Vec::new();
    let mut bytes_done = 0u64;
    let mut installed_files: BTreeMap<String, String> = BTreeMap::new();

    for (index, item) in manifest.files.iter().enumerate() {
        let target = dir.join(&item.path);
        let state = decide(&item, &target, &base, overwrite_user_edits);

        let mut wrote = false;
        match state {
            FileState::Unchanged => {
                unchanged += 1;
            }
            FileState::UserModified => {
                user_modified.push(item.path.clone());
            }
            FileState::Added | FileState::Updated => {
                let read_result = (|| -> Result<Vec<u8>, String> {
                    let mut entry = archive
                        .by_name(&item.path)
                        .map_err(|_| format!("安装包里没有 {}", item.path))?;
                    let mut buf = Vec::new();
                    entry
                        .read_to_end(&mut buf)
                        .map_err(|e| format!("读 {} 失败：{e}", item.path))?;
                    Ok(buf)
                })();
                match read_result {
                    Ok(buf) => {
                        let digest = hex(&Sha256::digest(&buf));
                        if digest != item.sha256 {
                            failed.push(item.path.clone());
                        } else if write_file_atomic(&target, &buf).is_err() {
                            failed.push(item.path.clone());
                        } else {
                            wrote = true;
                            if state == FileState::Added {
                                added += 1;
                            } else {
                                updated += 1;
                            }
                            installed_files.insert(item.path.clone(), digest);
                        }
                    }
                    Err(_) => failed.push(item.path.clone()),
                }
            }
            FileState::Stale | FileState::Failed => {}
        }

        if wrote || state == FileState::Unchanged {
            // 没变动的文件也要记进清单：下次升级才知道它没被改过
            if !installed_files.contains_key(&item.path) {
                if let Ok(digest) = sha256_file(&target) {
                    installed_files.insert(item.path.clone(), digest);
                }
            }
        }

        bytes_done += item.size;
        let _ = app.emit(
            "install-progress",
            Progress {
                phase: "install".into(),
                file: item.path.clone(),
                done: index + 1,
                total,
                bytes_done,
                bytes_total,
                state: Some(state),
            },
        );
    }

    // 卸载器：把安装器自己复制过去，卸载时用它
    if let Ok(exe) = std::env::current_exe() {
        let _ = fs::copy(&exe, dir.join(UNINSTALLER_NAME));
    }

    write_registry(&dir, &manifest.version, dir_size_kb(&dir)).ok();
    create_shortcut(&dir);
    // 壳自己那条卸载项删掉：控制面板里只留「墨落笔」
    let _ = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .delete_subkey_all(SHELL_UNINSTALL_KEY);

    let next = InstallManifest {
        version: manifest.version.clone(),
        files: installed_files,
    };
    write_install_manifest(&next).ok();

    let _ = app.emit(
        "install-progress",
        Progress {
            phase: "done".into(),
            file: String::new(),
            done: total,
            total,
            bytes_done,
            bytes_total,
            state: None,
        },
    );

    log_line(&format!(
        "装完了：新装 {} 个，更新 {} 个，跳过 {} 个，保留 {} 个，失败 {} 个",
        added,
        updated,
        unchanged,
        user_modified.len(),
        failed.len()
    ));

    Ok(InstallSummary {
        dir: dir.to_string_lossy().to_string(),
        version: manifest.version,
        added,
        updated,
        unchanged,
        user_modified,
        failed,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

/// 这个文件这次怎么处理。
fn decide(
    item: &PayloadFile,
    target: &Path,
    base: &InstallManifest,
    overwrite_user_edits: bool,
) -> FileState {
    if !target.exists() {
        return FileState::Added;
    }
    let Ok(disk) = sha256_file(target) else {
        return FileState::Failed;
    };
    if disk == item.sha256 {
        return FileState::Unchanged;
    }
    // 程序文件总是换新的：不换就升不了级
    if is_program_file(&item.path) {
        return FileState::Updated;
    }
    match base.files.get(&item.path) {
        Some(previous) if *previous == disk => FileState::Updated,
        // 用户改过：保留
        Some(_) => {
            if overwrite_user_edits {
                FileState::Updated
            } else {
                FileState::UserModified
            }
        }
        // 没有基线：不知道用户改没改过，按改过处理
        None => {
            if overwrite_user_edits {
                FileState::Updated
            } else {
                FileState::UserModified
            }
        }
    }
}

/// 卸载。
pub fn uninstall(dir: PathBuf, delete_data: bool) -> Result<(), String> {
    log_line(&format!("开始卸载：dir={} delete_data={delete_data}", dir.display()));

    // The uninstaller itself lives in this directory, and Windows does not
    // let a running file be deleted. So make a copy of ourselves in the temp
    // directory and let that copy do the deleting -- it is not in the install
    // directory, so it can remove it.
    let current = std::env::current_exe().ok();
    let running_inside = current
        .as_ref()
        .map(|exe| exe.starts_with(&dir))
        .unwrap_or(false);
    if running_inside {
        let exe = current.as_ref().unwrap();
        let copy =
            std::env::temp_dir().join(format!("inkdown-uninstall-{}.exe", std::process::id()));
        fs::copy(exe, &copy).map_err(|e| format!("复制卸载器失败：{e}"))?;
        let mut command = std::process::Command::new(&copy);
        command.args(["--uninstall", "--silent", "--dir", &dir.to_string_lossy()]);
        if delete_data {
            command.arg("--delete-data");
        }
        command
            .spawn()
            .map_err(|e| format!("卸载器副本起不来：{e}"))?;
        return Ok(());
    }

    // The uninstaller that spawned this copy may still be running: a file
    // that is in use cannot be deleted. Retry for a while -- it exits as
    // soon as the copy is on its way.
    use std::time::Duration;
    for _ in 0..30 {
        let mut left = false;
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                let ok = if path.is_dir() {
                    fs::remove_dir_all(&path).is_ok()
                } else {
                    fs::remove_file(&path).is_ok()
                };
                if !ok {
                    left = true;
                }
            }
        }
        let dir_gone = fs::remove_dir(&dir).is_ok();
        if !left && dir_gone {
            break;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    remove_registry();
    remove_shortcut();
    if delete_data {
        let _ = fs::remove_dir_all(data_dir());
    }

    // The copy cannot delete itself either (it is running): let cmd do it
    // in two seconds.
    if let Ok(exe) = std::env::current_exe() {
        let script = format!(
            "ping -n 3 127.0.0.1 > nul & del /f /q \"{}\"",
            exe.to_string_lossy()
        );
        let mut command = std::process::Command::new("cmd");
        command.args(["/C", &script]);
        // Same as above: cmd.exe would flash a console window.
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        let _ = command
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
    Ok(())
}

/// 现在的本机情况。
pub fn info(version: &str) -> InstallerInfo {
    let payload = payload_path();
    let manifest = read_payload_manifest(&payload).ok();
    let bytes = manifest
        .as_ref()
        .map(|m| m.files.iter().map(|f| f.size).sum())
        .unwrap_or(0);
    let has_models = manifest.as_ref().map(|m| {
        m.files
            .iter()
            .any(|f| f.path.starts_with("models/") || f.path.starts_with("inference/"))
    });
    let info = InstallerInfo {
        version: version.to_string(),
        default_dir: default_install_dir(),
        payload_found: payload.exists(),
        payload_path: payload.to_string_lossy().to_string(),
        payload_bytes: bytes,
        has_models: has_models.unwrap_or(false),
        installed: installed_version().is_some(),
        installed_version: installed_version().unwrap_or_default(),
        installed_dir: installed_dir().unwrap_or_default(),
        data_dir: data_dir().to_string_lossy().to_string(),
        uninstaller: UNINSTALLER_NAME.to_string(),
    };
    log_line(&format!(
        "本机情况：installed={} version={} dir={} 默认目录={} payload={}",
        info.installed,
        info.installed_version,
        info.installed_dir,
        info.default_dir,
        info.payload_path
    ));
    info
}

/// 默认安装目录：当前用户的程序目录。
pub fn default_install_dir() -> String {
    local_appdata()
        .join("Programs")
        .join("墨落笔")
        .to_string_lossy()
        .to_string()
}

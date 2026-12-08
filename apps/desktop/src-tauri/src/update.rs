//! 更新检测：看看有没有新版本。
//!
//! 清单是一份 `latest.json`，放在"资源地址"那个基址下（与模型资源同一个地方）：
//!
//! ```json
//! { "version": "0.1.0-beta.2",
//!   "notes": "这次改了什么",
//!   "publishedAt": "2026-12-08",
//!   "downloads": [ { "label": "Windows 小包", "url": "https://…", "size": 5898070,
//!                   "sha256": "…" } ] }
//! ```
//!
//! 基址可以换成任何服务器，所以"发布页在哪"不用写死在代码里。
//!
//! 这里只负责把清单取回来；比版本、挑平台的下载项在前端做 ——
//! 两端规则一样，写一处就够。
//!
//! 装更新走安装包：应用把新的安装包下下来、核对哈希，再拉起安装器。
//! 安装器自己按文件逐个比 —— 没变的文件不动（NSIS 的资源哈希清单、
//! MSI 的 util:Hash），所以升级不会把六百多兆的模型重写一遍。

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// 清单里的一个下载项。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownload {
    /// 给用户看的名字，比如"Windows 小包"
    pub label: String,
    /// 下载地址
    pub url: String,
    /// 字节数
    #[serde(default)]
    pub size: Option<u64>,
    /// 安装包的 SHA-256。给了就下完核对，对不上不装。
    #[serde(default)]
    pub sha256: Option<String>,
}

/// 发布清单。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateManifest {
    /// 版本号，比如 0.1.0-beta.2
    pub version: String,
    /// 发行说明
    #[serde(default)]
    pub notes: Option<String>,
    /// 发布日期
    #[serde(default)]
    pub published_at: Option<String>,
    /// 各平台的下载项
    #[serde(default)]
    pub downloads: Option<Vec<UpdateDownload>>,
}

/// 检查结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    /// 本机现在的版本
    pub current: String,
    /// 取到的清单；取不到就是空
    pub latest: Option<UpdateManifest>,
    /// 取不到的原因
    pub error: Option<String>,
}

/// 取一下清单（不下载任何东西）。
///
/// 清单只有几百字节，比下安装包轻得多：先问"有没有新的"，用户点了再下。
///
/// async 属性：这个命令要等网络，放在线程池里跑 —— 占住主线程的话，
/// 取清单的这十几秒里界面会僵住。
#[tauri::command(async)]
pub fn update_check(app: AppHandle, base_url: String) -> UpdateStatus {
    let current = app
        .package_info()
        .version
        .to_string();
    let base = base_url.trim_end_matches('/');
    let url = format!("{base}/latest.json");

    let client = match reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
    {
        Ok(client) => client,
        Err(e) => {
            return UpdateStatus {
                current,
                latest: None,
                error: Some(format!("建不了下载器：{e}")),
            }
        }
    };

    match client.get(&url).send() {
        Ok(response) if response.status().is_success() => match response.json::<UpdateManifest>() {
            Ok(manifest) => UpdateStatus {
                current,
                latest: Some(manifest),
                error: None,
            },
            Err(e) => UpdateStatus {
                current,
                latest: None,
                error: Some(format!("更新清单读不懂：{e}")),
            },
        },
        Ok(response) => UpdateStatus {
            current,
            latest: None,
            error: Some(format!("更新清单取不到：HTTP {}", response.status())),
        },
        Err(e) => UpdateStatus {
            current,
            latest: None,
            error: Some(format!("取不到更新清单：{e}")),
        },
    }
}

/// 用系统默认的浏览器打开一个链接。
///
/// 更新清单里给的是下载地址，得让用户能在浏览器里下。
/// 只放行 http/https —— 别拿这个命令去开本地文件或别的协议。
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let url = url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("只认 http 与 https 的地址".to_string());
    }
    open_in_browser(url)
}

/// 下安装包、核对哈希、交给安装器。
///
/// 升级走安装包：安装器自己按文件逐个比，没变的文件不动
/// （NSIS 的资源哈希清单、MSI 的 MsiFileHash），六百多兆的模型不会被重写一遍。
///
/// 应用要在这之前退出 —— 正在运行的程序文件被锁着，安装器换不掉。
#[tauri::command]
pub async fn update_install(app: AppHandle, url: String, sha256: Option<String>) -> Result<(), String> {
    let url = url.trim().to_string();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("只认 http 与 https 的地址".to_string());
    }
    let dir = updates_dir(&app)?;
    let target = dir.join(file_name_of(&url));
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        download_installer(&url, &target)?;
        if let Some(expected) = sha256.as_deref() {
            verify_sha256(&target, expected)?;
        }
        launch_installer(&target)
    })
    .await
    .map_err(|e| format!("更新任务起不来：{e}"))??;

    // 安装器要改文件，先把应用退掉；它装完会自己把应用拉起来
    app2.exit(0);
    Ok(())
}

/// 更新安装包放在哪儿。
fn updates_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("找不到应用数据目录：{e}"))?
        .join("updates");
    fs::create_dir_all(&dir).map_err(|e| format!("建不了下载目录：{e}"))?;
    Ok(dir)
}

/// 从下载地址里取出文件名。
fn file_name_of(url: &str) -> String {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    let name = path.rsplit('/').next().unwrap_or("").trim();
    if name.is_empty() {
        "update.exe".to_string()
    } else {
        name.to_string()
    }
}

/// 下安装包：断点续传，写到临时文件再改名。
fn download_installer(url: &str, target: &Path) -> Result<(), String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("建不了下载器：{e}"))?;
    let part = target.with_extension("part");
    let done = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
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
    }
    let mut out = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&part)
        .map_err(|e| format!("写不了 {}：{e}", part.display()))?;
    let mut buffer = vec![0u8; 1 << 18];
    loop {
        let read = response
            .read(&mut buffer)
            .map_err(|e| format!("下载 {url} 失败：{e}"))?;
        if read == 0 {
            break;
        }
        out.write_all(&buffer[..read])
            .map_err(|e| format!("写不了 {}：{e}", part.display()))?;
    }
    drop(out);
    fs::rename(&part, target).map_err(|e| format!("下载完了但改名失败：{e}"))?;
    Ok(())
}

/// 核对安装包的 SHA-256。
///
/// 对不上就不装：装坏了的包会把应用弄成半残。
fn verify_sha256(target: &Path, expected: &str) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    let mut file = fs::File::open(target).map_err(|e| format!("打不开下载好的安装包：{e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 18];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|e| format!("读不了安装包：{e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let actual = hasher.finalize();
    let actual = actual
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    if !actual.eq_ignore_ascii_case(expected.trim()) {
        let _ = fs::remove_file(target);
        return Err("安装包的校验对不上，没有装（可能是下载坏了）".to_string());
    }
    Ok(())
}

/// 拉起安装器。
///
/// NSIS 的安装包带 /UPDATE：就地升级，不卸载旧版本 ——
/// 卸载会把六百多兆的模型删掉再重装。
/// MSI 交给 msiexec 装，它自己知道怎么就地升级。
/// 组件 GUID 跨版本不变，没变的文件按哈希跳过（见安装包模板里的说明）。
/// MSI 装完不会把应用拉回来（/qb 没有那个复选框），脚本里再起一次。
///
/// 安装器要改正在运行的程序文件，所以要先等应用退出去。
#[cfg(windows)]
fn launch_installer(target: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let pid = std::process::id();

    // 用 PowerShell 等应用退出去再启动安装器：程序文件被锁着的时候装不上。
    // MSI 用 /qb：只弹进度条，没有"装完要不要打开应用"那个复选框 ——
    // 那个复选框勾上会把应用开一遍，脚本里再开一遍就开了两个。
    // 装完不会自己把应用拉回来，脚本里再起一次；NSIS 的安装包自己管这件事。
    let script = if name.ends_with(".msi") {
        let app = std::env::current_exe()
            .map(|p| p.display().to_string())
            .unwrap_or_default();
        format!(
            "Wait-Process -Id {pid} -ErrorAction SilentlyContinue; \
             Start-Process -FilePath 'msiexec.exe' -ArgumentList '/i \"{}\" /qb' -Wait; \
             Start-Process -FilePath '{}'",
            target.display(),
            app
        )
    } else {
        format!(
            "Wait-Process -Id {pid} -ErrorAction SilentlyContinue; \
             Start-Process -FilePath '{}' -ArgumentList '/UPDATE'",
            target.display()
        )
    };

    std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("拉不起安装器：{e}"))
}

#[cfg(not(windows))]
fn launch_installer(_target: &Path) -> Result<(), String> {
    Err("这个平台暂时不能就地装更新".to_string())
}

/// 各平台打开链接的办法。
#[cfg(windows)]
fn open_in_browser(url: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let wide: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
    // ShellExecuteW 返回值大于 32 才是成功；小于等于 32 是错误码
    let code = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if (code as isize) <= 32 {
        Err(format!("打不开链接（{code:?}）"))
    } else {
        Ok(())
    }
}

#[cfg(target_os = "macos")]
fn open_in_browser(url: &str) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打不开链接：{e}"))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_in_browser(url: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打不开链接：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 清单读得懂() {
        let manifest: UpdateManifest = serde_json::from_str(
            r#"{"version":"0.1.0-beta.2","notes":"改了啥","publishedAt":"2026-12-08",
                "downloads":[{"label":"Windows 小包","url":"https://x/y.exe","size":123}]}"#,
        )
        .expect("清单读不懂");
        assert_eq!(manifest.version, "0.1.0-beta.2");
        assert_eq!(manifest.notes.as_deref(), Some("改了啥"));
        assert_eq!(manifest.published_at.as_deref(), Some("2026-12-08"));
        let downloads = manifest.downloads.unwrap();
        assert_eq!(downloads.len(), 1);
        assert_eq!(downloads[0].label, "Windows 小包");
        assert_eq!(downloads[0].size, Some(123));
    }

    #[test]
    fn 清单可以只有版本号() {
        let manifest: UpdateManifest = serde_json::from_str(r#"{"version":"0.2.0"}"#).expect("读不懂");
        assert_eq!(manifest.version, "0.2.0");
        assert!(manifest.notes.is_none());
        assert!(manifest.downloads.is_none());
    }

    #[test]
    fn 文件名从地址里取() {
        assert_eq!(file_name_of("https://x/y/setup.exe"), "setup.exe");
        assert_eq!(file_name_of("https://x/y/setup.exe?v=2"), "setup.exe");
        assert_eq!(file_name_of("https://x/y/"), "update.exe");
    }

    #[test]
    fn 哈希对得上才装() {
        use sha2::{Digest, Sha256};
        let path = std::env::temp_dir().join("inkmath-update-hash-test.bin");
        fs::write(&path, b"hello").unwrap();
        let mut hasher = Sha256::new();
        hasher.update(b"hello");
        let good = hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        assert!(verify_sha256(&path, &good).is_ok());
        // 对不上就当没下过
        assert!(verify_sha256(&path, "00000000").is_err());
        assert!(!path.exists());
    }
}

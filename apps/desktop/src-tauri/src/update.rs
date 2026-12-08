//! 更新检测：看看有没有新版本。
//!
//! 清单是一份 `latest.json`，放在"资源地址"那个基址下（与模型资源同一个地方）：
//!
//! ```json
//! { "version": "0.1.0-beta.2",
//!   "notes": "这次改了什么",
//!   "publishedAt": "2026-12-08",
//!   "downloads": [ { "label": "Windows 小包", "url": "https://…", "size": 5898070 } ] }
//! ```
//!
//! 基址可以换成任何服务器，所以"发布页在哪"不用写死在代码里。
//!
//! 这里只负责把清单取回来；比版本、挑平台的下载项在前端做 ——
//! 两端规则一样，写一处就够。

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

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
#[tauri::command]
pub fn update_check(app: AppHandle, base_url: String) -> UpdateStatus {    let current = app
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
}

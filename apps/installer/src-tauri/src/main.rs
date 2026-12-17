// 墨落笔 安装器。
//
// 自己写的安装器：界面是 WebView2 里画的 HTML（不是系统原生控件），
// 装文件的活儿在 engine.rs 里。
//
// 命令行参数：
//   --uninstall        以卸载器身份启动
//   --dir <路径>       安装/卸载的目录
//   --delete-data      卸载时连应用数据一起删
//   --overwrite-edits  覆盖用户改过的文件（默认保留）
//
// 没有 WebView2 的机器上这个程序起不来 —— 那种情况由外层的 NSIS
// 引导器用原生向导页兜底。

#![cfg_attr(all(not(debug_assertions), not(test)), windows_subsystem = "windows")]

mod engine;

use std::path::PathBuf;

use engine::{InstallSummary, InstallerInfo};
use tauri::{AppHandle, Manager, State};

/// 安装器运行时共享的状态。
struct InstallerState {
    version: String,
}

#[tauri::command]
fn installer_info(state: State<'_, InstallerState>) -> InstallerInfo {
    engine::info(&state.version)
}

/// 装一遍。后台线程里跑，进度用事件发回来。
#[tauri::command]
async fn installer_install(
    app: AppHandle,
    dir: String,
    overwrite_user_edits: bool,
) -> Result<InstallSummary, String> {
    let path = PathBuf::from(&dir);
    tauri::async_runtime::spawn_blocking(move || engine::install(app, path, overwrite_user_edits))
        .await
        .map_err(|e| format!("安装线程起不来：{e}"))?
}

#[tauri::command]
async fn installer_uninstall(dir: String, delete_data: bool) -> Result<(), String> {
    let path = PathBuf::from(&dir);
    tauri::async_runtime::spawn_blocking(move || engine::uninstall(path, delete_data))
        .await
        .map_err(|e| format!("卸载线程起不来：{e}"))?
}

/// 装完之后把应用拉起来。fetch_models 让它顺手把模型补齐。
#[tauri::command]
fn installer_launch_app(dir: String, fetch_models: bool) -> Result<(), String> {
    let exe = PathBuf::from(&dir).join("app").join("inkdown-desktop.exe");
    if !exe.exists() {
        return Err("应用不在那儿".into());
    }
    engine::log_line(&format!("拉起应用：{}", exe.display()));
    let mut command = std::process::Command::new(&exe);
    if fetch_models {
        command.arg("--fetch-models");
    }
    command
        .current_dir(exe.parent().unwrap())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("应用起不来：{e}"))
}

/// 打开一个目录（安装目录、数据目录）。
#[tauri::command]
fn installer_open_folder(path: String) -> Result<(), String> {
    std::process::Command::new("explorer")
        .arg(&path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打不开目录：{e}"))
}

/// 关掉窗口。
#[tauri::command]
fn installer_close(app: AppHandle) {
    if let Some(window) = app.get_webview_window("installer") {
        let _ = window.close();
    }
}

/// 隐藏窗口：静默安装时用（--silent）。
#[tauri::command]
fn installer_hide(app: AppHandle) {
    if let Some(window) = app.get_webview_window("installer") {
        let _ = window.hide();
    }
}

/// 最小化。
#[tauri::command]
fn installer_minimize(app: AppHandle) {
    if let Some(window) = app.get_webview_window("installer") {
        let _ = window.minimize();
    }
}

/// 按内容调整窗口高度：界面自己画的东西高度不固定，
/// 与其留一条能拖的滚动条，不如让窗口跟着内容长。
#[tauri::command]
fn installer_set_height(app: AppHandle, height: f64) {
    if let Some(window) = app.get_webview_window("installer") {
        let scale = window.scale_factor().unwrap_or(1.0);
        if let Ok(size) = window.inner_size() {
            let _ = window.set_size(tauri::PhysicalSize::new(size.width, (height * scale) as u32));
        }
    }
}

/// 往日志里写一行（静默模式出错时，界面没有地方报错）。
#[tauri::command]
fn installer_log(message: String) {
    engine::log_line(&message);
}

/// 记下这次静默安装成没成。
///
/// 外层引导器读不到退出码，只能看这个标记文件。
#[tauri::command]
fn installer_failure_marker(message: String, failed: bool) {
    if failed {
        engine::write_failure_marker(&message);
    } else {
        engine::clear_failure_marker();
    }
}

/// 命令行里的参数：界面靠它决定是安装还是卸载。
#[tauri::command]
fn installer_args() -> Vec<String> {
    std::env::args().skip(1).collect()
}

/// 我是不是卸载器？
///
/// 安装时会把安装器自己复制一份到安装目录，名字是 uninstall-inkdown.exe。
/// 那一份就是卸载器：Windows 的「应用和功能」与开始菜单的卸载项都是
/// 直接调它、不带参数的，所以它得自己认出自己。
#[tauri::command]
fn installer_is_uninstaller() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|exe| {
            exe.file_name()
                .map(|name| name.to_string_lossy().to_lowercase())
        })
        .map(|name| name == engine::UNINSTALLER_NAME.to_lowercase())
        .unwrap_or(false)
}

/// 要不要安静地装。
///
/// 外层那个 NSIS 引导器不知道用户有没有要求静默安装（NSIS 的 ${Silent}
/// 与 IfSilent 都是编译期的，脚本里写了 SilentInstall silent 就恒为真），
/// 所以由环境变量来说话：INKDOWN_INSTALLER_SILENT=1 就静默。
#[tauri::command]
fn installer_silent_env() -> bool {
    match std::env::var("INKDOWN_INSTALLER_SILENT") {
        Ok(value) => {
            let value = value.trim();
            !value.is_empty() && value != "0"
        }
        Err(_) => false,
    }
}

fn main() {
    let version = env!("CARGO_PKG_VERSION").to_string();
    tauri::Builder::default()
        .manage(InstallerState { version })
        .invoke_handler(tauri::generate_handler![
            installer_info,
            installer_install,
            installer_uninstall,
            installer_launch_app,
            installer_open_folder,
            installer_close,
            installer_hide,
            installer_minimize,
            installer_args,
            installer_silent_env,
            installer_is_uninstaller,
            installer_log,
            installer_failure_marker,
            installer_set_height,
        ])
        .run(tauri::generate_context!())
        .expect("安装器起不来");
}

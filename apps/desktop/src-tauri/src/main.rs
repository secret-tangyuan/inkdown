// InkDown 桌面壳。
//
// 前端与 Web 版共用同一份构建产物，装配逻辑全部放在 packages 里。
// 这里只负责创建窗口、打包配置与本地推理服务的托管。

// 发布版是窗口程序（不弹控制台）。
// 测试二进制要留控制台：否则跑 cargo test --release 什么输出都看不到，
// 只知道"失败了"，不知道哪一条失败。
#![cfg_attr(all(not(debug_assertions), not(test)), windows_subsystem = "windows")]

mod inference;
mod resources;
mod update;

use inference::Inference;
use tauri::Manager;

/// 启动参数。
///
/// 安装器装完应用时，如果用户勾了「装完顺手把模型补齐」，
/// 它会用 `--fetch-models` 把应用拉起来：应用看到它就开始下载模型。
#[tauri::command]
fn startup_options() -> serde_json::Value {
    let fetch_models = std::env::args().any(|arg| arg == "--fetch-models");
    serde_json::json!({ "fetchModels": fetch_models })
}

fn main() {
    let app = tauri::Builder::default()
        .manage(Inference::new())
        .invoke_handler(tauri::generate_handler![
            startup_options,
            inference::inference_status,
            inference::inference_start,
            inference::inference_stop,
            resources::resources_status,
            resources::resources_manifest,
            resources::resources_download,
            resources::resources_delete,
            update::update_check,
            update::update_install,
            update::open_url,
        ])
        .build(tauri::generate_context!())
        .expect("创建 InkDown 桌面端失败");

    // 资源目录要 AppHandle 才算得出来（应用本地数据目录），建好之后再挂上
    let handle = app.handle().clone();
    let dir = resources::Resources::dir(&handle)
        .unwrap_or_else(|| std::env::temp_dir().join("inkdown-resources"));
    // 完整安装包里已经带着推理资源（小包没有），记下来：
    // 那种用户不用下载，界面也不该说"还没下载"
    let packaged = handle
        .path()
        .resource_dir()
        .ok()
        .map(|d| d.join("inference"));
    app.manage(resources::Resources::new(dir, packaged));

    inference::run(app);
}

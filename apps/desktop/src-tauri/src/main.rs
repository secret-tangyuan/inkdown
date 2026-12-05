// InkMath 桌面壳。
//
// 前端与 Web 版共用同一份构建产物，装配逻辑全部放在 packages 里。
// 这里只负责创建窗口、打包配置与本地推理服务的托管。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod inference;

use inference::Inference;

fn main() {
    let app = tauri::Builder::default()
        .manage(Inference::new())
        .invoke_handler(tauri::generate_handler![
            inference::inference_status,
            inference::inference_start,
            inference::inference_stop,
        ])
        .build(tauri::generate_context!())
        .expect("创建 InkMath 桌面端失败");

    inference::run(app);
}

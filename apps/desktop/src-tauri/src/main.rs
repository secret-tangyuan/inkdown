// InkMath 桌面壳。
//
// 前端与 Web 版共用同一份构建产物，装配逻辑全部放在 packages 里。
// 这里只负责创建窗口与打包配置。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("启动 InkMath 桌面端失败");
}

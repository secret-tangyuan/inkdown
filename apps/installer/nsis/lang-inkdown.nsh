; 墨落笔 安装外壳的提示文案。
; 单独一个文件、带 BOM：makensis 读到不带 BOM 的非 ASCII 脚本会报
; "Bad text encoding"，所以主脚本 setup.nsi 保持纯 ASCII。
; 这里用语言 ID 0（中性语言），主脚本没有插入 MUI_LANGUAGE，
; 所以这些字符串不受界面语言影响。

LangString inkdownWebview2Missing 0 "这台机器上没有 Microsoft Edge WebView2 运行时。$\r$\n$\r$\n墨落笔的安装界面要用它绘制，现在装不了。装上运行时之后重新运行这个安装包就行。$\r$\n$\r$\n现在打开下载页吗？"

LangString inkdownInstallFailed 0 "安装没有完成。可以重新运行这个安装包。"

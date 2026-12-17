# 打包 Windows 安装包（自研安装器那条路）。
#
# 产物是单个 exe：
#   1. 桌面应用本体（Rust + 前端）
#   2. 安装器（一个 Tauri 应用，界面是 WebView2 里画的 HTML）
#   3. 安装内容打成 payload.zip（清单 + 文件）
#   4. NSIS 外壳把这三样打成 setup.exe，并把安装器拉起来
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File tools/build_installer.ps1
#   powershell -ExecutionPolicy Bypass -File tools/build_installer.ps1 -WithModels
param(
    # 完整包：把模型权重与推理运行库一起打进去
    [switch]$WithModels,
    # 只编前端与安装器，不重编桌面应用（桌面应用刚编过的时候用）
    [switch]$SkipDesktop,
    # 安装包的文件名（不含路径）。CI 用它把两个包区分开。
    [string]$OutName
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

# cargo 一般不在 PATH 里（rustup 装在自己的目录下）
if (Test-Path "$env:USERPROFILE\.cargo\bin") {
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
}

$version = '0.1.0-2'
# 版本以桌面端的 tauri.conf.json 为准（那是发布出去的版本号）。
# 这里只写一份，桌面端改版本时安装包跟着改。
$desktopConf = Get-Content (Join-Path $repo 'apps\desktop\src-tauri\tauri.conf.json') -Raw -Encoding UTF8 |
    ConvertFrom-Json
$version = $desktopConf.version
$dist = Join-Path $repo 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null

function Find-Makensis {
    $cmd = Get-Command makensis -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    # 系统装的 NSIS（CI 的 runner 镜像里带一份，在 Program Files 下）
    $system = @(
        "${env:ProgramFiles(x86)}\NSIS\makensis.exe",
        "$env:ProgramFiles\NSIS\makensis.exe"
    )
    foreach ($exe in $system) {
        if ($exe -and (Test-Path $exe)) { return $exe }
    }
    # Tauri CLI 自己下载的那份
    $candidates = Get-ChildItem "$env:LOCALAPPDATA\tauri" -Directory -Filter 'NSIS*' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending
    foreach ($dir in $candidates) {
        $exe = Join-Path $dir.FullName 'makensis.exe'
        if (Test-Path $exe) { return $exe }
        $exe = Join-Path $dir.FullName 'Bin\makensis.exe'
        if (Test-Path $exe) { return $exe }
    }
    throw '找不到 makensis（NSIS）。装一个 NSIS，或者让 Tauri CLI 装过（%LOCALAPPDATA%\tauri\NSIS*）。'
}

Write-Host '==> 前端'
npm run build --workspace @inkdown/web | Out-Host

if (-not $SkipDesktop) {
    Write-Host '==> 桌面应用'
    Push-Location 'apps\desktop\src-tauri'
    cargo build --release
    Pop-Location
    if ($LASTEXITCODE -ne 0) { throw "桌面应用编译失败（退出码 $LASTEXITCODE）" }
}

Write-Host '==> 安装器'
# 安装器的前端要自己编：这里走的是 cargo build，不是 tauri build，
# tauri.conf.json 里的 beforeBuildCommand 不会被执行。
npm run build --workspace @inkdown/installer | Out-Host
Push-Location 'apps\installer\src-tauri'
cargo build --release
Pop-Location
# 编译失败要停下来：接着走会用旧的可执行文件打出一个看着正常的包
if ($LASTEXITCODE -ne 0) { throw "安装器编译失败（退出码 $LASTEXITCODE）" }
$installerExe = Join-Path $repo 'apps\installer\src-tauri\target\release\inkdown-installer.exe'
if (-not (Test-Path $installerExe)) { throw "安装器没编出来：$installerExe" }

Write-Host '==> 安装内容'
$payload = Join-Path $dist 'payload.zip'
$args = @('tools/make_installer_payload.py', '--out', $payload, '--version', $version)
if ($WithModels) {
    # 模型权重与推理运行库：
    # 权重在 models/out，投影文件在 data/raw/models，两边都要；
    # 推理运行库在桌面端的 resources/inference 里（已经摆好）
    # 只收这两个：models/out 里还有一堆实验用的 gguf（vlm-f16、vlm-q8、9B 的…），
    # 完整包不需要它们
    $weights = Join-Path $repo 'models\out\vlm-v2-q4.gguf'
    $projector = Join-Path $repo 'data\raw\models\mmproj-Qwen3.5-0.8B-Q8_0.gguf'
    $inference = Join-Path $repo 'apps\desktop\src-tauri\resources\inference'
    if (-not (Test-Path $inference)) {
        Write-Host '    先摆推理资源'
        & powershell -NoProfile -ExecutionPolicy Bypass -File 'tools\prepare-inference-resources.ps1' | Out-Host
    }
    $args += @('--models', "$weights,$projector", '--inference', $inference)
}
python @args | Out-Host

Write-Host '==> 外壳'
$makensis = Find-Makensis
if (-not $OutName) { $OutName = "墨落笔_${version}_x64-setup.exe" }
$outExe = Join-Path $dist $OutName
& $makensis '-WX' `
    "-DINSTALLER=$installerExe" `
    "-DPAYLOAD=$payload" `
    "-DOUTFILE=$outExe" `
    'apps\installer\nsis\setup.nsi' | Out-Host
if ($LASTEXITCODE -ne 0) {
    throw "makensis 失败了（退出码 $LASTEXITCODE）"
}

$size = [math]::Round((Get-Item $outExe).Length / 1MB, 1)
Write-Host "==> 完成：$outExe（$size MB）"

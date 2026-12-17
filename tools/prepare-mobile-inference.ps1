# 把本地推理服务的运行库与权重摆到安卓打包目录
#
# 移动端也要在应用内托管 llama-server，运行库与权重跟桌面端一样大，
# 不进 Git。构建前先跑这个脚本：
#
#   运行库 → apps/mobile/android/app/src/main/jniLibs/arm64-v8a/
#   权重   → apps/mobile/android/app/src/main/assets/llama/
#
# 安卓运行库来自 llama.cpp 官方发布包（arm64），带调试信息有二百多兆，
# 脚本会尽量剥掉（找不到剥壳工具就原样拷，只是包大一些）。
#
# 运行库不能放在 assets 里再拷进应用私有目录：Android 10 起，
# targetSdk 29+ 的应用不允许执行私有目录里的文件（sepolicy 的 W^X 限制）。
# jniLibs 里的文件由系统解压到原生库目录，那里是唯一能执行的地方。
#
# -SkipWeights：只摆运行库，不摆权重 —— 小安装包用。
#   权重改成第一次使用时从网络下载（见 apps/mobile/.../ResourcesPlugin.java）。

param(
    # 运行库目录：不给就在 data/raw/llama 里找
    [string]$RuntimeDir,

    # 小安装包：只摆运行库，权重靠下载
    [switch]$SkipWeights
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$abi = 'arm64-v8a'
$jni = Join-Path $root "apps/mobile/android/app/src/main/jniLibs/$abi"
$assets = Join-Path $root 'apps/mobile/android/app/src/main/assets/llama'
# 许可文本单独放一个目录：assets/llama 里放的是权重，
# 小安装包要把权重清掉（改成下载），但许可文本两种包都要带。
$assetLicenses = Join-Path $root 'apps/mobile/android/app/src/main/assets/licenses'

# ---------- 找运行库 ----------

function Find-RuntimeDir {
    param([string]$Override)

    if ($Override) {
        if (-not (Test-Path $Override)) { throw "指定的运行库目录不存在：$Override" }
        return (Resolve-Path $Override).Path
    }

    $dl = Join-Path $root 'data/raw/llama/android-arm64-dl'
    if (Test-Path $dl) {
        # 下载下来的发布包还没解开，就地解开
        # 用系统自带的 tar，别用 Git 带的那个：它把 C:\ 开头的路径当成远程主机
        # Linux 上没有 SystemRoot，直接用系统的 tar
        $systemTar = if ($env:SystemRoot) { Join-Path $env:SystemRoot 'System32/tar.exe' } else { $null }
        $tarExe = if ($systemTar -and (Test-Path $systemTar)) { $systemTar } else { 'tar' }
        Get-ChildItem $dl -Filter '*.tar.gz' | ForEach-Object {
            $target = Join-Path $dl ($_.Name -replace '\.tar\.gz$', '')
            if (-not (Test-Path $target)) {
                New-Item -ItemType Directory -Force -Path $target | Out-Null
                & $tarExe -xzf $_.FullName -C $target
                if ($LASTEXITCODE -ne 0) { throw "解包失败：$($_.FullName)" }
            }
        }
    }

    $search = Join-Path $root 'data/raw/llama/android-arm64'
    if (Test-Path $search) {
        $dir = Get-ChildItem $search -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'llama-server') } | Select-Object -First 1
        if ($dir) { return $dir.FullName }
    }

    # 下载解开的也在候选里：发布包解开后是 android-arm64-dl\<包名>\llama-server，
    # 跟手工摆的 android-arm64\<目录>\ 不是同一个地方，两个都得找
    $dlSearch = Join-Path $root 'data/raw/llama/android-arm64-dl'
    if (Test-Path $dlSearch) {
        $dir = Get-ChildItem $dlSearch -Recurse -Directory |
            Where-Object { Test-Path (Join-Path $_.FullName 'llama-server') } |
            Select-Object -First 1
        if ($dir) { return $dir.FullName }
    }

    throw "找不到安卓版 llama-server。先下载官方发布包，或用 -RuntimeDir 指定目录。"
}

# ---------- 找剥壳工具 ----------

function Find-StripTool {
    if ($env:STRIP_TOOL -and (Test-Path $env:STRIP_TOOL)) { return $env:STRIP_TOOL }

    $cmd = Get-Command llvm-strip -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }

    # Android SDK 里的 NDK 自带 llvm-strip
    foreach ($sdkRoot in @($env:ANDROID_SDK_ROOT, $env:ANDROID_HOME, (Join-Path $root 'data/raw/android-sdk'))) {
        if (-not $sdkRoot) { continue }
        $ndk = Join-Path $sdkRoot 'ndk'
        if (-not (Test-Path $ndk)) { continue }
        $strip = Get-ChildItem $ndk -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -in @('llvm-strip', 'llvm-strip.exe') } |
            Select-Object -First 1
        if ($strip) { return $strip.FullName }
    }

    # Rust 工具链里的 objcopy 也能剥 ELF，支持任意架构
    # 注意别用 $home 这个名字：那是 PowerShell 的只读变量
    $userHome = if ($env:USERPROFILE) { $env:USERPROFILE } else { $env:HOME }
    $rustlib = Join-Path $userHome '.rustup/toolchains'
    if (Test-Path $rustlib) {
        # Linux 上的可执行文件没有 .exe 后缀
        $objcopy = Get-ChildItem $rustlib -Recurse -File |
            Where-Object { $_.Name -in @('rust-objcopy', 'rust-objcopy.exe') } |
            Select-Object -First 1
        if ($objcopy) { return $objcopy.FullName }
    }

    return $null
}

# ---------- 剥壳 ----------
# rust-objcopy 是动态链到工具链里的 libLLVM 的，直接跑会报
# "error while loading shared libraries: libLLVM.so..."，
# 得把工具链的 lib 目录挂到 LD_LIBRARY_PATH 上。
# 剥壳只是省点包体积，失败不该拦住构建。

function Invoke-Strip {
    param([string]$Tool, [string]$Target)

    $saved = $env:LD_LIBRARY_PATH
    if ($Tool -like '*rust-objcopy*') {
        $dir = Split-Path -Parent $Tool
        while ($dir -and (Split-Path -Leaf $dir) -ne 'lib') { $dir = Split-Path -Parent $dir }
        if ($dir) {
            $env:LD_LIBRARY_PATH = if ($saved) { "$dir" + [System.IO.Path]::PathSeparator + $saved } else { $dir }
        }
    }
    try {
        & $Tool --strip-debug $Target
        if ($LASTEXITCODE -ne 0) { throw "退出码 $LASTEXITCODE" }
    } finally {
        $env:LD_LIBRARY_PATH = $saved
    }
}

function Try-Strip {
    param([string]$Tool, [string]$Target)
    if (-not $Tool) { return }
    try {
        Invoke-Strip $Tool $Target
    } catch {
        Write-Warning "剥壳失败（不影响构建）：$Target —— $($_.Exception.Message)"
    }
}

$runtime = Find-RuntimeDir $RuntimeDir
$strip = Find-StripTool
if ($strip) {
    Write-Host "剥壳工具：$strip"
} else {
    Write-Host "没找到剥壳工具，运行库会原样拷入（包大一些）"
}

New-Item -ItemType Directory -Force -Path $jni | Out-Null
New-Item -ItemType Directory -Force -Path $assets | Out-Null

# ---------- 运行库 ----------
# jniLibs 只收 lib 开头的文件，所以可执行文件也要改成 lib*.so 的名字

$runtimeFiles = @(
    'libllama-server-impl.so'
    'libllama-common.so'
    'libmtmd.so'
    'libllama.so'
    'libggml.so'
    'libggml-base.so'
) + (Get-ChildItem $runtime -Filter 'libggml-cpu-android_*.so' | Select-Object -ExpandProperty Name)

foreach ($name in $runtimeFiles) {
    $src = Join-Path $runtime $name
    if (-not (Test-Path $src)) { throw "缺少运行库文件：$src" }
    $target = Join-Path $jni $name
    Copy-Item $src $target -Force
    Try-Strip $strip $target
}

$server = Join-Path $runtime 'llama-server'
if (-not (Test-Path $server)) { throw "缺少运行库文件：$server" }
$serverTarget = Join-Path $jni 'libllama-server-bin.so'
Copy-Item $server $serverTarget -Force
Try-Strip $strip $serverTarget

# llama.cpp 的 MIT 许可文本跟运行库一起进 APK：
# MIT 要求再分发时把版权声明与许可声明一并交给接收方。
# 权重是 Qwen3.5 微调来的（Apache-2.0），许可文本同样要跟着走。
New-Item -ItemType Directory -Force -Path $assetLicenses | Out-Null
Copy-Item (Join-Path $root 'licenses/llama.cpp-LICENSE.txt') `
    (Join-Path $assetLicenses 'llama.cpp-LICENSE.txt') -Force
Copy-Item (Join-Path $root 'licenses/Apache-2.0.txt') `
    (Join-Path $assetLicenses 'Apache-2.0.txt') -Force

# ---------- 模型权重 ----------

if ($SkipWeights) {
    # 小安装包：包里不带权重，装完由用户第一次使用时下载
    if (Test-Path $assets) { Remove-Item $assets -Recurse -Force }
    $runtimeSize = [math]::Round((Get-ChildItem $jni -File | Measure-Object Length -Sum).Sum / 1MB, 1)
    Write-Host "mobile inference resources ready: runtime $runtimeSize MB, weights skipped (downloaded on first use)"
    return
}

$models = @{
    'models/out/vlm-v2-q4.gguf'                    = 'vlm-v2-q4.gguf'
    'data/raw/models/mmproj-Qwen3.5-0.8B-Q8_0.gguf' = 'mmproj-Qwen3.5-0.8B-Q8_0.gguf'
}

foreach ($rel in $models.Keys) {
    $src = Join-Path $root $rel
    if (-not (Test-Path $src)) {
        # 桌面端打包目录里也有同一份权重，桌面端摆好了就拿它
        $fallback = Join-Path $root 'apps/desktop/src-tauri/resources/inference'
        $src = Join-Path $fallback $models[$rel]
    }
    if (-not (Test-Path $src)) { throw "缺少模型文件：$rel（先跑 models 的导出脚本）" }
    Copy-Item $src (Join-Path $assets $models[$rel]) -Force
}

# ---------- 清单 ----------
# 安卓侧靠它判断哪些文件要重拷：字节数对得上就跳过

$files = Get-ChildItem $assets -File | Where-Object { $_.Name -ne 'manifest.json' }
$entries = $files | ForEach-Object { '"{0}": {1}' -f $_.Name, $_.Length }
$manifest = "{`n  `"files`": {`n    " + ($entries -join ",`n    ") + "`n  }`n}"
# 不带 BOM：安卓侧直接把它当 JSON 解析，开头多三个字节就报错
[System.IO.File]::WriteAllText((Join-Path $assets 'manifest.json'), $manifest, (New-Object System.Text.UTF8Encoding($false)))

$runtimeSize = [math]::Round((Get-ChildItem $jni -File | Measure-Object Length -Sum).Sum / 1MB, 1)
$assetSize = [math]::Round((Get-ChildItem $assets -File | Measure-Object Length -Sum).Sum / 1MB, 1)
Write-Host "mobile inference resources ready: runtime $runtimeSize MB, weights $assetSize MB"

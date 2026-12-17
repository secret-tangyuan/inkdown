# 把本地推理服务的运行库与权重摆到打包目录
#
# 桌面端要把 llama-server 与模型权重一起打进安装包，
# 但这些文件加起来有六百多兆，不进 Git。
# 构建前先跑这个脚本把文件从 data/raw 与 models/out 拷到 resources/inference。

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$bin = Join-Path $root 'data/raw/llama/bin'
$dst = Join-Path $root 'apps/desktop/src-tauri/resources/inference'

New-Item -ItemType Directory -Force -Path $dst | Out-Null

# CPU 运行库：去掉 CUDA 与其它工具，只留 llama-server 真正需要的
$runtime = @(
    'llama-server.exe'
    'llama-server-impl.dll'
    'llama-common.dll'
    'llama.dll'
    'mtmd.dll'
    'ggml.dll'
    'ggml-base.dll'
    'libomp.dll'
) + (Get-ChildItem $bin -Filter 'ggml-cpu-*.dll' | Select-Object -ExpandProperty Name)

foreach ($name in $runtime) {
    $src = Join-Path $bin $name
    if (-not (Test-Path $src)) { throw "缺少运行库文件：$src" }
    Copy-Item $src (Join-Path $dst $name) -Force
}

# 模型权重：微调后的多模态主模型与视觉投影器
$models = @{
    'models/out/vlm-v2-q4.gguf'                    = 'vlm-v2-q4.gguf'
    'data/raw/models/mmproj-Qwen3.5-0.8B-Q8_0.gguf' = 'mmproj-Qwen3.5-0.8B-Q8_0.gguf'
}

foreach ($rel in $models.Keys) {
    $src = Join-Path $root $rel
    if (-not (Test-Path $src)) { throw "缺少模型文件：$src（先跑 models 的导出脚本）" }
    Copy-Item $src (Join-Path $dst $models[$rel]) -Force
}

# llama.cpp 的 MIT 许可文本要跟运行库一起装进去：
# MIT 要求再分发时把版权声明与许可声明一并交给接收方。
$license = Join-Path $root 'licenses/llama.cpp-LICENSE.txt'
if (-not (Test-Path $license)) { throw "缺少许可文本：$license" }
Copy-Item $license (Join-Path $dst 'LICENSE-llama.cpp.txt') -Force

# 权重是 Qwen3.5 微调来的（Apache-2.0），许可文本同样要跟着走。
$apache = Join-Path $root 'licenses/Apache-2.0.txt'
if (-not (Test-Path $apache)) { throw "缺少许可文本：$apache" }
Copy-Item $apache (Join-Path $dst 'LICENSE-Apache-2.0.txt') -Force

$files = Get-ChildItem $dst -File
$size = [math]::Round(($files | Measure-Object Length -Sum).Sum / 1MB, 1)
Write-Host "inference resources ready: $($files.Count) files, $size MB"

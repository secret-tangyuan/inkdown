$ErrorActionPreference = "Continue"
# 代理从环境变量拿，不写死在仓库里：INK_PROXY 优先，其次标准的 HTTPS_PROXY。
# 都没有就直连。
$proxy = if ($env:INK_PROXY) { $env:INK_PROXY } else { $env:HTTPS_PROXY }
if (-not $proxy) { $proxy = "" }
$dl = "tools\fastdl.py"
$dst = "data\raw\models"
New-Item -ItemType Directory -Force -Path $dst | Out-Null

$jobs = @(
  @{ name = "llamacpp";  url = "https://github.com/ggml-org/llama.cpp/releases/download/b12898/llama-b12898-bin-win-cuda-12.4-x64.zip"; out = "data\raw\llama\llama-cuda.zip" },
  @{ name = "cudart";    url = "https://github.com/ggml-org/llama.cpp/releases/download/b12898/cudart-llama-bin-win-cuda-12.4-x64.zip"; out = "data\raw\llama\cudart.zip" },
  @{ name = "q08b";      url = "https://huggingface.co/ggml-org/Qwen3.5-0.8B-GGUF/resolve/main/Qwen3.5-0.8B-Q4_0.gguf"; out = "$dst\Qwen3.5-0.8B-Q4_0.gguf" },
  @{ name = "mmproj08";  url = "https://huggingface.co/ggml-org/Qwen3.5-0.8B-GGUF/resolve/main/mmproj-Qwen3.5-0.8B-Q8_0.gguf"; out = "$dst\mmproj-Qwen3.5-0.8B-Q8_0.gguf" },
  @{ name = "q9b";       url = "https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/main/Qwen3.5-9B-Q4_K_M.gguf"; out = "$dst\Qwen3.5-9B-Q4_K_M.gguf" },
  @{ name = "mmproj9b";  url = "https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/main/mmproj-BF16.gguf"; out = "$dst\mmproj-Qwen3.5-9B-BF16.gguf" }
)

foreach ($j in $jobs) {
  if ((Test-Path $j.out) -and ((Get-Item $j.out).Length -gt 1MB)) {
    Write-Output ("SKIP {0} (exists)" -f $j.name)
    continue
  }
  Write-Output ("=== START {0} ===" -f $j.name)
  python $dl $j.url $j.out --workers 24 --chunk-mb 8 --proxy $proxy 2>&1 | Select-Object -Last 2
  if (Test-Path $j.out) {
    Write-Output ("DONE {0}: {1:N1} MB" -f $j.name, ((Get-Item $j.out).Length/1MB))
  } else {
    Write-Output ("FAILED {0}" -f $j.name)
  }
}
Write-Output "ALL DONE"

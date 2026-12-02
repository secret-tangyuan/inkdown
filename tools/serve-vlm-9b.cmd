@echo off
setlocal
cd /d "%~dp0.."
set PATH=%CD%\data\raw\llama\bin;%PATH%
data\raw\llama\bin\llama-server.exe ^
  -m data\raw\models\Qwen3.5-9B-Q4_K_M.gguf ^
  --mmproj data\raw\models\mmproj-Qwen3.5-9B-BF16.gguf ^
  --host 127.0.0.1 --port 8099 ^
  -ngl 6 -c 2048 --image-min-tokens 1024

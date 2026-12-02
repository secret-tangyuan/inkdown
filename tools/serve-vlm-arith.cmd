@echo off
setlocal
cd /d "%~dp0.."
set PATH=%CD%\data\raw\llama\bin;%PATH%
data\raw\llama\bin\llama-server.exe ^
  -m models\out\vlm-arith-q4.gguf ^
  --mmproj data\raw\models\mmproj-Qwen3.5-0.8B-Q8_0.gguf ^
  --host 127.0.0.1 --port 8096 ^
  -ngl 0 -c 4096 --image-min-tokens 1024

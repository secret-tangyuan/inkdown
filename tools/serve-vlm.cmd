@echo off
REM ???????????????? VLM ?????
setlocal
set LLAMA_DIR=%~dp0..\..\data\raw\llama\bin
set MODEL_DIR=%~dp0..\..\data\raw\models

if "%1"=="" set MODEL=%MODEL_DIR%\Qwen3.5-0.8B-Q4_0.gguf
if not "%2"=="" set MODEL=%2
if "%3"=="" set MMPROJ=%MODEL_DIR%\mmproj-Qwen3.5-0.8B-Q8_0.gguf
if not "%4"=="" set MMPROJ=%4

"%LLAMA_DIR%\llama-server.exe" ^
  -m "%MODEL%" --mmproj "%MMPROJ%" ^
  --host 127.0.0.1 --port 8080 ^
  -ngl 99 -c 4096 --no-warmup ^
  --chat-template qwen3 ^
  --log-disable

endlocal

# -*- coding: utf-8 -*-
"""按顺序拉取运行时与模型，逐个做尺寸校验，进度实时写日志。"""
import os, subprocess, sys, time

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

# 代理从环境变量拿，不写死在仓库里：INK_PROXY 优先，其次标准的 HTTPS_PROXY。
PROXY = os.environ.get('INK_PROXY') or os.environ.get('HTTPS_PROXY') or ''
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FASTDL = os.path.join(ROOT, 'tools', 'fastdl.py')

JOBS = [
    ('llamacpp',  'https://github.com/ggml-org/llama.cpp/releases/download/b12898/llama-b12898-bin-win-cuda-12.4-x64.zip', 'data/raw/llama/llama-cuda.zip'),
    ('cudart',    'https://github.com/ggml-org/llama.cpp/releases/download/b12898/cudart-llama-bin-win-cuda-12.4-x64.zip', 'data/raw/llama/cudart.zip'),
    ('qwen08b',   'https://huggingface.co/ggml-org/Qwen3.5-0.8B-GGUF/resolve/main/Qwen3.5-0.8B-Q4_0.gguf', 'data/raw/models/Qwen3.5-0.8B-Q4_0.gguf'),
    ('mmproj08b', 'https://huggingface.co/ggml-org/Qwen3.5-0.8B-GGUF/resolve/main/mmproj-Qwen3.5-0.8B-Q8_0.gguf', 'data/raw/models/mmproj-Qwen3.5-0.8B-Q8_0.gguf'),
    ('qwen09b',   'https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/main/Qwen3.5-9B-Q4_K_M.gguf', 'data/raw/models/Qwen3.5-9B-Q4_K_M.gguf'),
    ('mmproj09b', 'https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/main/mmproj-BF16.gguf', 'data/raw/models/mmproj-Qwen3.5-9B-BF16.gguf'),
]

def main():
    os.chdir(ROOT)
    for name, url, dest in JOBS:
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        print(f'=== {name} -> {dest} ===', flush=True)
        t0 = time.time()
        proc = subprocess.run(
            [sys.executable, FASTDL, url, dest, '--workers', '24', '--chunk-mb', '8', '--proxy', PROXY],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace')
        for line in (proc.stdout or '').splitlines():
            print(f'  {line}', flush=True)
        ok = proc.returncode == 0 and os.path.exists(dest)
        size = os.path.getsize(dest) / 1e6 if os.path.exists(dest) else 0
        print(f'--- {name} {"OK" if ok else "FAIL"} {size:.1f} MB in {time.time()-t0:.0f}s ---', flush=True)

if __name__ == '__main__':
    main()

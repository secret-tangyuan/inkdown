# -*- coding: utf-8 -*-
"""用并发下载器把基座模型拉到本地目录，绕开 hub 在代理下的断流。"""
import os, json, subprocess, sys, urllib.request

# 代理从环境变量拿，不写死在仓库里：INK_PROXY 优先，其次标准的 HTTPS_PROXY。
PROXY = os.environ.get('INK_PROXY') or os.environ.get('HTTPS_PROXY') or ''
FASTDL = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fastdl.py')
REPO = os.environ.get('BASE_REPO', 'Qwen/Qwen3.5-0.8B')
DEST = os.path.join('models', 'base', REPO.split('/')[-1])

op = (urllib.request.build_opener(urllib.request.ProxyHandler({'http': PROXY, 'https': PROXY}))
      if PROXY else urllib.request.build_opener())
url = f'https://huggingface.co/api/models/{REPO}/tree/main?recursive=1'
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
with op.open(req, timeout=60) as r:
    tree = json.loads(r.read())

files = [e['path'] for e in tree if e['type'] == 'file']
keep = [f for f in files if f.endswith(('.json', '.jinja', '.safetensors', '.txt', '.model'))]
os.makedirs(DEST, exist_ok=True)
print('需要下载:', len(keep), '个文件 ->', DEST, flush=True)

for name in keep:
    if name.startswith('onnx/') or '/' in name and not name.startswith('model'):
        continue
    out = os.path.join(DEST, name.replace('/', '__'))
    if os.path.exists(out) and os.path.getsize(out) > 1024:
        print('  已存在', name, flush=True)
        continue
    src = f'https://huggingface.co/{REPO}/resolve/main/{name}'
    print('  下载', name, flush=True)
    proc = subprocess.run([sys.executable, FASTDL, src, out, '--workers', '24', '--chunk-mb', '8', '--proxy', PROXY],
                          stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    if proc.returncode != 0:
        print('  失败', name, flush=True)
print('完成', flush=True)

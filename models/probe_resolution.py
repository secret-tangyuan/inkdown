# -*- coding: utf-8 -*-
"""同一批样本用不同尺寸渲染，比较视觉塔的可读性。"""
import sys, json, re, os, base64, urllib.request
sys.path.insert(0, 'tools')
from inkml_dataset import parse_inkml, render
from symbol_corpus import inkml_root, inkml_files
import xml.etree.ElementTree as ET

INKML = '{http://www.w3.org/2003/InkML}'
PROMPT = '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。'


def truth_latex(path):
    root = ET.parse(path).getroot()
    for ann in root.iter(INKML + 'annotation'):
        if ann.get('type') == 'truth':
            t = (ann.text or '').strip()
            return t[1:-1] if t.startswith('$') else t
    return None


def norm(t):
    t = t.strip()
    t = re.sub(r'```[a-z]*', '', t).replace('```', '')
    t = re.sub(r'\\(mbox|mathrm|text|mathbf)\s*\{([^{}]*)\}', r'\2', t)
    t = re.sub(r'\\(left|right|!|,|;|quad|qquad)', '', t)
    t = t.replace('$', '').replace(' ', '')
    return t.strip()


def ask(endpoint, img_bytes):
    b64 = base64.b64encode(img_bytes).decode()
    body = {'messages': [{'role': 'user', 'content': [
        {'type': 'text', 'text': PROMPT},
        {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + b64}}]}],
        'temperature': 0, 'max_tokens': 96,
        'chat_template_kwargs': {'enable_thinking': False}}
    req = urllib.request.Request(endpoint, data=json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read())['choices'][0]['message'].get('content', '')


root = inkml_root()
import glob
files = inkml_files(root, 'train')
holdout = [json.loads(l) for l in open('data/expr/arith-holdout.vlm.jsonl', encoding='utf-8')]
# 找到 holdout 对应的 inkml
name_map = {os.path.splitext(os.path.basename(r['image']))[0].replace(' ', '_'): r for r in holdout}

sizes = [128, 256, 384]
tally = {s: [0, 0] for s in sizes}
for f in files:
    key = os.path.splitext(os.path.basename(f))[0].replace(' ', '_')
    if key not in name_map:
        continue
    want = name_map[key]['latex']
    try:
        strokes, groups = parse_inkml(f)
    except Exception:
        continue
    used = [strokes[r] for lb, refs in groups for r in refs if 0 <= r < len(strokes)]
    if not used:
        continue
    for size in sizes:
        img = render(used, height=size, pad=int(size * 0.05))
        if img is None:
            continue
        import io as _io
        buf = _io.BytesIO(); img.save(buf, 'PNG')
        got = norm(ask('http://127.0.0.1:8097/v1/chat/completions', buf.getvalue()))
        tally[size][1] += 1
        if got == norm(want):
            tally[size][0] += 1
        if size == sizes[-1]:
            print(f'  {size}px  真:{want}  猜:{got}')
    if tally[sizes[-1]][1] >= 8:
        break

for s in sizes:
    ok, n = tally[s]
    print(f'渲染高度 {s}px: {ok}/{n} = {ok/max(n,1):.3f}')

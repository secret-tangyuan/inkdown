# -*- coding: utf-8 -*-
"""横排算式子集上的 VLM 转写评测。"""
import os, sys, glob, json, base64, urllib.request, time
sys.path.insert(0, 'models')
sys.path.insert(0, 'tools')
from inkml_parse import parse_inkml
from symbol_corpus import inkml_root, inkml_files

ARITH = set('0123456789+-x/=().')


def horizontal(strokes):
    pts = [p for s in strokes for p in s]
    if not pts:
        return False
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    w = max(xs) - min(xs)
    h = max(ys) - min(ys)
    return h > 0 and w / h > 1.6


def ask(path, prompt):
    b64 = base64.b64encode(open(path, 'rb').read()).decode()
    body = {
        'messages': [{'role': 'user', 'content': [
            {'type': 'text', 'text': prompt},
            {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + b64}},
        ]}],
        'temperature': 0, 'max_tokens': 96,
        'chat_template_kwargs': {'enable_thinking': False},
    }
    req = urllib.request.Request('http://127.0.0.1:8099/v1/chat/completions',
                                 data=json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=180) as r:
        out = json.loads(r.read())
    return out['choices'][0]['message'].get('content', '')


def norm(t):
    t = t.strip()
    for a, b in [('```latex', ''), ('```', ''), ('$', ''), ('\\left', ''), ('\\right', ''),
                 ('\\times', 'x'), ('\\div', '/'), ('\\cdot', 'x'), ('\\!', ''), ('\\,', ''),
                 ('\\;', ''), ('\\ ', ' '), (' ', '')]:
        t = t.replace(a, b)
    return t.strip()


PROMPT = '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。'

root = inkml_root()
picked = []
for f in inkml_files(root, 'train'):
    try:
        strokes, groups = parse_inkml(f)
    except Exception:
        continue
    if not groups or not strokes:
        continue
    truth = ' '.join(lb for lb, _ in groups)
    if not set(truth.replace(' ', '')) <= ARITH:
        continue
    if not horizontal(strokes):
        continue
    picked.append((f, truth))
    if len(picked) >= 40:
        break

ok = 0
t0 = time.time()
shown = 0
for f, truth in picked:
    name = os.path.splitext(os.path.basename(f))[0].replace(' ', '_') + '.png'
    path = f'data/expr/train/{name}'
    if not os.path.exists(path):
        continue
    try:
        got = ask(path, PROMPT)
    except Exception as ex:
        print('请求失败', ex)
        break
    if norm(got) == norm(truth):
        ok += 1
    elif shown < 12:
        shown += 1
        print(f'  真: {truth}\n  猜: {norm(got)}')
n = len(picked)
print(f'横排算式转写准确率: {ok}/{n} = {ok/max(n,1):.4f}  平均每条 {(time.time()-t0)/max(n,1):.2f}s')

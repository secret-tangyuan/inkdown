# -*- coding: utf-8 -*-
"""用 inkml 里的 LaTeX 真值评测 VLM 转写。"""
import os, sys, glob, json, base64, urllib.request, time, re
import xml.etree.ElementTree as ET

sys.path.insert(0, 'tools')
from symbol_corpus import inkml_root, inkml_files

INKML = '{http://www.w3.org/2003/InkML}'


def truth_latex(path):
    root = ET.parse(path).getroot()
    for ann in root.iter(INKML + 'annotation'):
        if ann.get('type') == 'truth':
            t = (ann.text or '').strip()
            if t.startswith('$') and t.endswith('$'):
                return t[1:-1]
            return t
    return None


def ask(path, prompt):
    b64 = base64.b64encode(open(path, 'rb').read()).decode()
    body = {
        'messages': [{'role': 'user', 'content': [
            {'type': 'text', 'text': prompt},
            {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + b64}},
        ]}],
        'temperature': 0, 'max_tokens': 128,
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
    t = re.sub(r'```[a-z]*', '', t)
    t = t.replace('```', '')
    for a, b in [('\\left', ''), ('\\right', ''), ('\\!', ''), ('\\,', ''), ('\\;', ''),
                 ('\\dfrac', '\\frac'), ('\\times', '\\times'), (' ', ''), ('$', '')]:
        t = t.replace(a, b)
    return t.strip()


PROMPT = '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。'


def main():
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else 40
    root = inkml_root()
    files = inkml_files(root, 'test')
    picked = []
    for f in files:
        lt = truth_latex(f)
        if not lt:
            continue
        # 只取纯算术的真值
        plain = lt.replace('\\frac', ' / ').replace('\\times', 'x').replace('\\cdot', 'x')
        if not re.fullmatch(r'[0-9x\+\-\*/=\(\)\.\s]+', plain):
            continue
        picked.append((f, lt))
        if len(picked) >= limit:
            break

    ok = 0
    t0 = time.time()
    shown = 0
    for f, truth in picked:
        name = os.path.splitext(os.path.basename(f))[0].replace(' ', '_') + '.png'
        path = f'data/expr/test/{name}'
        if not os.path.exists(path):
            continue
        got = ask(path, PROMPT)
        if norm(got) == norm(truth):
            ok += 1
        elif shown < 12:
            shown += 1
            print(f'  真: {truth}\n  猜: {norm(got)}')
    n = len(picked)
    print(f'LaTeX 真值评测: {ok}/{n} = {ok/max(n,1):.4f}  平均每条 {(time.time()-t0)/max(n,1):.2f}s')


if __name__ == '__main__':
    main()

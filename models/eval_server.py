# -*- coding: utf-8 -*-
"""通过本地推理服务评测转写准确率（与 App 走同一条路径）。"""
import os, json, re, base64, urllib.request, time, argparse

PROMPT = '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。'


def norm(t):
    t = t.strip()
    t = re.sub(r'```[a-z]*', '', t)
    t = t.replace('```', '')
    t = re.sub(r'\\(mbox|mathrm|text|mathbf)\s*\{([^{}]*)\}', r'\2', t)
    t = re.sub(r'\\(left|right|!|,|;|quad|qquad)', '', t)
    t = t.replace('\\dfrac', '\\frac').replace('\\cdot', '\\times')
    t = t.replace('$', '').replace(' ', '')
    return t.strip()


def ask(endpoint, path, timeout=300):
    b64 = base64.b64encode(open(path, 'rb').read()).decode()
    body = {'messages': [{'role': 'user', 'content': [
        {'type': 'text', 'text': PROMPT},
        {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + b64}}]}],
        'temperature': 0, 'max_tokens': 96,
        'chat_template_kwargs': {'enable_thinking': False}}
    req = urllib.request.Request(endpoint, data=json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        out = json.loads(r.read())
    return out['choices'][0]['message'].get('content', '')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--endpoint', default='http://127.0.0.1:8098/v1/chat/completions')
    ap.add_argument('--data', default='data/expr/arith-holdout.vlm.jsonl')
    ap.add_argument('--limit', type=int, default=80)
    ap.add_argument('--max-len', type=int, default=0, help='只评测长度不超过该值的短式子')
    a = ap.parse_args()
    rows = [json.loads(l) for l in open(a.data, encoding='utf-8')]
    if a.max_len:
        rows = [r for r in rows if len(r['latex']) <= a.max_len]
    rows = rows[:a.limit]
    ok = 0
    t0 = time.time()
    shown = 0
    for r in rows:
        got = ask(a.endpoint, r['image'])
        if norm(got) == norm(r['latex']):
            ok += 1
        elif shown < 12:
            shown += 1
            print(f'  真: {r["latex"]}\n  猜: {norm(got)}')
    n = len(rows)
    print(f'转写准确率: {ok}/{n} = {ok/max(n,1):.4f}  平均每条 {(time.time()-t0)/max(n,1):.2f}s')

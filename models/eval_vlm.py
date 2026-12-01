# -*- coding: utf-8 -*-
"""用本地 llama-server 评测多模态模型的手写转写能力。

只量"转写准不准"，不涉及求值：模型的输出与数据集标注逐字符比对。
"""
import os, sys, json, base64, argparse, time
import urllib.request

PROXY = ''


def ask(endpoint, image_path, prompt, timeout=180):
    with open(image_path, 'rb') as f:
        b64 = base64.b64encode(f.read()).decode()
    body = {
        'messages': [{
            'role': 'user',
            'content': [
                {'type': 'text', 'text': prompt},
                {'type': 'image_url', 'image_url': {'url': f'data:image/png;base64,{b64}'}},
            ],
        }],
        'temperature': 0,
        'max_tokens': 96,
    }
    req = urllib.request.Request(endpoint, data=json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        out = json.loads(r.read())
    return out['choices'][0]['message']['content']


def normalize(text):
    """把 LaTeX 归一到与数据集标注同形，便于比对。"""
    t = text.strip()
    for a, b in [('\\left', ''), ('\\right', ''), ('\\times', 'x'), ('\\div', '/'),
                 ('\\cdot', 'x'), ('\\!', ''), ('\\,', ''), ('\\;', ''), ('\\ ', ' '),
                 ('$', ''), ('\\(', ''), ('\\)', '')]:
        t = t.replace(a, b)
    t = t.replace(' ', '')
    return t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--endpoint', default='http://127.0.0.1:8080/v1/chat/completions')
    ap.add_argument('--limit', type=int, default=60)
    ap.add_argument('--prompt', default='把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。')
    ap.add_argument('--data', default='data/expr/test.jsonl')
    ap.add_argument('--image-root', default='data/expr')
    a = ap.parse_args()

    recs = [json.loads(l) for l in open(a.data, encoding='utf-8')]
    if a.limit:
        recs = recs[:a.limit]

    exact = 0
    t0 = time.time()
    shown = 0
    for r in recs:
        path = os.path.join(a.image_root, r['image'])
        if not os.path.exists(path):
            continue
        try:
            out = ask(a.endpoint, path, a.prompt)
        except Exception as ex:
            print('请求失败:', ex)
            break
        got = normalize(out)
        want = normalize(r['label'])
        if got == want:
            exact += 1
        elif shown < 15:
            shown += 1
            print(f"  真: {r['label']}\n  猜: {out.strip()}\n")
    n = len(recs)
    print(f'整式转写完全正确: {exact}/{n} = {exact/max(n,1):.4f}  用时 {time.time()-t0:.0f}s')


if __name__ == '__main__':
    main()

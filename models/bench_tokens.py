# -*- coding: utf-8 -*-
"""不同图像 token 预算下的速度与准确率对比。"""
import os, subprocess, sys, time, json, re, base64, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
PY = sys.executable
PROMPT = '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。'


def norm(t):
    t = t.strip()
    t = re.sub(r'```[a-z]*', '', t).replace('```', '')
    for a, b in [('\\left', ''), ('\\right', ''), ('\\!', ''), ('\\,', ''), ('\\;', ''),
                 ('\\times', 'x'), ('\\div', '/'), ('\\cdot', 'x'), (' ', ''), ('$', '')]:
        t = t.replace(a, b)
    return t.strip()


def ask(path, endpoint):
    b64 = base64.b64encode(open(path, 'rb').read()).decode()
    body = {'messages': [{'role': 'user', 'content': [
        {'type': 'text', 'text': PROMPT},
        {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + b64}}]}],
        'temperature': 0, 'max_tokens': 96,
        'chat_template_kwargs': {'enable_thinking': False}}
    req = urllib.request.Request(endpoint, data=json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=600) as r:
        out = json.loads(r.read())
    return out['choices'][0]['message'].get('content', ''), time.time() - t0


def main():
    rows = [json.loads(l) for l in open('data/expr/arith-holdout.vlm.jsonl', encoding='utf-8')][:40]
    endpoint = 'http://127.0.0.1:8099/v1/chat/completions'
    for tok in [256, 512, 1024]:
        subprocess.run(['cmd', '/c', f'tools\\serve-vlm-tok.cmd {tok}'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       creationflags=0x08000000)
        time.sleep(28)
        ok = 0
        lat = []
        for r in rows:
            try:
                got, dt = ask(r['image'], endpoint)
            except Exception as e:
                print(f'  {tok} tokens: 服务未就绪 {e}')
                break
            lat.append(dt)
            ok += (norm(got) == norm(r['latex']))
        if lat:
            lat.sort()
            print(f'image-min-tokens={tok}: 准确率 {ok}/{len(lat)} = {ok/len(lat):.3f}  '
                  f'中位耗时 {lat[len(lat)//2]*1000:.0f}ms  最大 {lat[-1]*1000:.0f}ms', flush=True)
        subprocess.run(['taskkill', '/F', '/IM', 'llama-server.exe'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(3)


if __name__ == '__main__':
    main()

# -*- coding: utf-8 -*-
"""微调模型的一键流程：合并 -> 导出 GGUF -> 起服务 -> 评测。"""
import os, subprocess, sys, time, json, re, base64, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
PY = sys.executable


def sh(cmd, **kw):
    print('$', ' '.join(cmd), flush=True)
    return subprocess.run(cmd, **kw)


def norm(t):
    t = t.strip()
    t = re.sub(r'```[a-z]*', '', t).replace('```', '')
    for a, b in [('\\left', ''), ('\\right', ''), ('\\!', ''), ('\\,', ''), ('\\;', ''),
                 ('\\times', 'x'), ('\\div', '/'), ('\\cdot', 'x'), (' ', ''), ('$', '')]:
        t = t.replace(a, b)
    return t.strip()


def ask(endpoint, path, prompt):
    b64 = base64.b64encode(open(path, 'rb').read()).decode()
    body = {'messages': [{'role': 'user', 'content': [
        {'type': 'text', 'text': prompt},
        {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + b64}}]}],
        'temperature': 0, 'max_tokens': 96,
        'chat_template_kwargs': {'enable_thinking': False}}
    req = urllib.request.Request(endpoint, data=json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read())['choices'][0]['message'].get('content', '')


def main():
    lora = sys.argv[1] if len(sys.argv) > 1 else 'models/out/vlm-lora-v2'
    merged = 'models/out/vlm-merged-v2'
    f16 = 'models/out/vlm-v2-f16.gguf'
    q4 = 'models/out/vlm-v2-q4.gguf'
    port = 8095

    if not os.path.exists(q4):
        sh([PY, 'models/merge_and_convert.py', '--lora', lora, '--merged', merged,
            '--out', f16, '--outtype', 'f16'], stdout=sys.stdout, stderr=sys.stdout)
        sh([r'data\raw\llama\bin\llama-quantize.exe', f16, q4, 'Q4_K_M'],
           stdout=sys.stdout, stderr=sys.stdout)
    print(f'模型: {q4}  {os.path.getsize(q4)/1e6:.0f} MB', flush=True)

    server = subprocess.Popen(['cmd', '/c', 'tools/serve-vlm-v2.cmd'],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(25)
    endpoint = f'http://127.0.0.1:{port}/v1/chat/completions'
    prompt = '把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。'

    rows = [json.loads(l) for l in open('data/expr/arith-holdout.vlm.jsonl', encoding='utf-8')]
    ok = 0
    t0 = time.time()
    for r in rows:
        got = ask(endpoint, r['image'], prompt)
        if norm(got) == norm(r['latex']):
            ok += 1
        else:
            print(f'  真: {r["latex"]}\n  猜: {norm(got)}', flush=True)
    n = len(rows)
    print(f'微调后整式准确率: {ok}/{n} = {ok/max(n,1):.4f}  平均每条 {(time.time()-t0)/max(n,1):.2f}s', flush=True)
    server.terminate()


if __name__ == '__main__':
    main()

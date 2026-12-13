"""量多模态后端在横排语料上的两种用法：自己转写，和拿着端侧结果纠错。

- plain：只给图，让模型转写（现在的做法）
- fix：给图，再给端侧识出来的记号，让模型核对改正

只跑本地推理服务，不联网。用法：python tools/probe_vlm_fix.py [样本数]
"""
import base64
import io
import json
import os
import re
import sys
import urllib.request

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "apps/web/public/data/horiz_train.json")
DUMP = os.path.join(ROOT, "shots/audit_dump13.json")
ENDPOINT = os.environ.get("VLM_ENDPOINT", "http://127.0.0.1:8099/v1/chat/completions")


def render(strokes, height=128, pad=6, width_cap=1024):
    pts = [p for s in strokes for p in s]
    xs = [p["x"] for p in pts]
    ys = [p["y"] for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    w = max(maxx - minx, 1e-6)
    h = max(maxy - miny, 1e-6)
    scale = (height - 2 * pad) / h
    img_w = min(width_cap, max(16, int(w * scale) + 2 * pad))
    img = Image.new("L", (img_w, height), 255)
    dr = ImageDraw.Draw(img)
    lw = max(1.6, height * 0.028)

    def to_px(p):
        return (pad + (p["x"] - minx) * (img_w - 2 * pad) / w, height - pad - (p["y"] - miny) * scale)

    for s in strokes:
        if len(s) == 1:
            x, y = to_px(s[0])
            dr.ellipse([x - lw / 2, y - lw / 2, x + lw / 2, y + lw / 2], fill=0)
        else:
            dr.line([to_px(p) for p in s], fill=0, width=int(round(lw)), joint="curve")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def ask(message, image_url, max_tokens=200):
    payload = {
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": message},
            {"type": "image_url", "image_url": {"url": image_url}},
        ]}],
        "temperature": 0,
        "max_tokens": max_tokens,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    req = urllib.request.Request(ENDPOINT, data=json.dumps(payload).encode(),
                                headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as resp:
        out = json.loads(resp.read().decode())
    return out["choices"][0]["message"].get("content") or ""


PLAIN = "把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。"
FIX = ("把这张手写数学表达式的图像转写成 LaTeX。下面是另一个识别器先读出来的结果，"
       "它可能把符号认错了。请看图核对，改正认错的地方，"
       "但不要改动它本来就对的部分。只输出改正后的 LaTeX，不要解释。\n"
       "识别器的结果：{cand}")


def normalize(text):
    """把一段 LaTeX 摊成一串记号：数字、字母、运算符、括号。"""
    if isinstance(text, list):
        return [str(t) for t in text]
    if not text:
        return []
    t = text.replace("\\left", "").replace("\\right", "")
    t = re.sub(r"\\(times|cdot|cdotp)\b", "*", t)
    t = re.sub(r"\\(div)\b", "/", t)
    t = re.sub(r"\\(pm)\b", "+", t)
    t = re.sub(r"\\(frac)\s*\{([^{}]*)\}\s*\{([^{}]*)\}", r"(\1)/(\2)", t)
    t = t.replace("{", "(").replace("}", ")")
    t = re.sub(r"\\[a-zA-Z]+", " ", t)
    out = []
    for m in re.finditer(r"\d+\.\d+|\d+|[A-Za-z]|[+\-*/=()]", t):
        out.append(m.group(0))
    return out


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 20
    data = json.load(open(DATA, encoding="utf-8"))
    dump = json.load(open(DUMP, encoding="utf-8"))
    stats = {"onnx": 0, "plain": 0, "fix": 0, "n": 0}
    for i in range(min(n, len(data), len(dump))):
        truth = normalize(dump[i]["truth"])
        if not truth:
            continue
        cand = dump[i]["onnx"]
        url = render(data[i]["strokes"])
        plain = normalize(ask(PLAIN, url))
        fix = normalize(ask(FIX.format(cand=" ".join(cand)), url))
        stats["n"] += 1
        stats["onnx"] += 1 if cand == truth else 0
        stats["plain"] += 1 if plain == truth else 0
        stats["fix"] += 1 if fix == truth else 0
        print(f"[{i}] 真值={len(truth)} 端侧={'对' if cand == truth else '错'} "
              f"plain={'对' if plain == truth else '错'} fix={'对' if fix == truth else '错'}", flush=True)
        print(f"     真值 : {' '.join(truth)}")
        print(f"     端侧 : {' '.join(cand)}")
        print(f"     plain: {' '.join(plain)}")
        print(f"     fix  : {' '.join(fix)}", flush=True)
    print(json.dumps(stats, ensure_ascii=False))


if __name__ == "__main__":
    main()

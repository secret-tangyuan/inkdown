"""测多模态后端的两样能力：会不会调工具，会不会按标记格式输出。

换模型之后跑一遍就知道这两条路还通不通：

    python tools/probe_vlm.py 3

只用本地推理服务，不联网。测出来的东西：
- llama.cpp 的 Qwen3.5 模板能把工具说明渲染进提示词（/apply-template 看得见），
  但现在这份权重不会真的调工具：tool_choice 给 auto 或 required 都只回散文，
  required 那次还自己算了一遍数（模型给数就是编数，core 不收）。
- 让模型按 `<latex>…</latex> <kind>…</kind>` 的格式回答，它也照旧只给式子。

所以 `useTools` 默认关着，解释器由 core 按自己的顺序挑。
"""
import base64
import io
import json
import os
import sys
import urllib.request

from PIL import Image, ImageDraw

DATA = "apps/web/public/data/horiz_train.json"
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


def ask(message, image_url, tools=None, tool_choice=None, max_tokens=256):
    payload = {
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": message},
            {"type": "image_url", "image_url": {"url": image_url}},
        ]}],
        "temperature": 0,
        "max_tokens": max_tokens,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = tool_choice or "auto"
    req = urllib.request.Request(ENDPOINT, data=json.dumps(payload).encode(),
                                headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as resp:
        out = json.loads(resp.read().decode())
    return out["choices"][0]["message"]


TOOLS = [
    {"type": "function", "function": {
        "name": name,
        "description": desc,
        "parameters": {
            "type": "object",
            "properties": {"latex": {"type": "string", "description": "这一行的 LaTeX"}},
            "required": ["latex"],
        },
    }}
    for name, desc in (
        ("evaluate", "普通算式，算出一个数"),
        ("assignment", "给变量定值，比如 x = 3"),
        ("identity", "两边都是数的等式，比如 1+1 = 2"),
        ("equation", "要解出来的方程，比如 2x = 6"),
        ("inequality", "不等式，比如 x > 3"),
        ("solution-set", "几个候选值，比如 x = 2, 3"),
    )
]

PLAIN = "把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。"
MARKER = ("把这张手写数学表达式的图像转写成 LaTeX。"
          "严格按这个格式回答，一行，不要别的文字：\n"
          "<latex>转写结果</latex> <kind>这一行的读法</kind>\n"
          "kind 只能是 evaluate、equation、assignment、identity、inequality、solution-set 之一。")


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 4
    data = json.load(open(DATA, encoding="utf-8"))
    for i, s in enumerate(data[:n]):
        url = render(s["strokes"])
        print("=" * 70)
        print("真值:", s["latex"])
        for name, msg, tools, choice in (
            ("plain ", PLAIN, None, None),
            ("marker", MARKER, None, None),
            ("tools ", "把这张手写数学表达式的图像转写成 LaTeX，并说明这一行该怎么读。", TOOLS, "auto"),
            ("tools*", "把这张手写数学表达式的图像转写成 LaTeX，并说明这一行该怎么读。", TOOLS, "required"),
        ):
            msg_out = ask(msg, url, tools, choice)
            content = msg_out.get("content")
            calls = msg_out.get("tool_calls")
            print(f"  [{name}] content={content!r}")
            if calls:
                print(f"  [{name}] tool_calls={json.dumps(calls, ensure_ascii=False)}")


if __name__ == "__main__":
    main()

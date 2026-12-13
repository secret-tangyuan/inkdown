"""筛选手写公式识别后端：按结构类型分层量 LaTeX 转写准不准。

用同源语料（`data/bench/test.vlm.jsonl`，图与 LaTeX 真值来自同一遍解析），
挑出分式、根号、幂、上下标、纯算式五类各若干条，逐条送后端转写，比对。

    python tools/screen_formula.py --backend vlm --n-per 12
    python tools/screen_formula.py --backend vlm --n-per 12 --show 8

**方向**：基准里的图是正的（人看得懂），但现在这份多模态权重是在**倒的**图上
训的（`data/expr/` 的训练图翻了 y，见 `packages/recognizer/src/vlm/backend.ts`
里的 `LEGACY_FLIP_Y`）。所以问它之前默认把图上下翻一次 ——
不然量的是"它读不懂正着的字"，不是"它读得懂多少"。
要量正着的图用 `--no-flip`。

比对口径与 tools/audit_stats.mjs 一致（先看清结构，再看值）：
- exact   规范化后 token 完全相同
- edit    token 级编辑距离占真值长度的比例（越小越好）
- struct  关键结构命令（\\frac \\sqrt ^ _）命中与否对得上

只用本地推理服务，不联网。
"""
import argparse
import base64
import collections
import json
import os
import re
import sys
import urllib.request

DATA = "data/bench/test.vlm.jsonl"
ENDPOINT = os.environ.get("VLM_ENDPOINT", "http://127.0.0.1:8099/v1/chat/completions")

PROMPT = "把这张手写数学表达式的图像转写成 LaTeX。只输出转写结果，不要计算，不要解释。"

# 结构分类：一条可以同时属于几类
CATS = {
    "frac": lambda t: "\\frac" in t,
    "sqrt": lambda t: "\\sqrt" in t,
    "pow": lambda t: "^" in t,
    "sub": lambda t: bool(re.search(r"_\{?[a-zA-Z0-9]", t)),
    "plain": lambda t: not ("\\frac" in t or "\\sqrt" in t or "^" in t
                            or re.search(r"_\{?[a-zA-Z0-9]", t)),
}

# 规范化的等价替换（两边同样处理）
EQUIV = [
    (r"\\left", ""), (r"\\right", ""), (r"\\!", ""), (r"\\,", ""), (r"\\;", ""),
    (r"\\dfrac", r"\\frac"), (r"\\tfrac", r"\\frac"),
    (r"\\cdot", "*"), (r"\\times", "*"), (r"\\div", "/"),
    (r"\\le(?![a-zA-Z])", "<="), (r"\\ge(?![a-zA-Z])", ">="), (r"\\neq", "!="),
    (r"\\pi", "\\pi "),
]


def norm_tokens(text: str):
    """把 LaTeX 拆成 token 序列：命令、字母、数字、运算符、括号。"""
    t = text.strip()
    for pat, rep in EQUIV:
        t = re.sub(pat, lambda _m, r=rep: r, t)
    t = t.replace("$", "")
    t = re.sub(r"[{}]", "", t)
    toks = []
    for m in re.finditer(r"\\[a-zA-Z]+|\\.|\d+(?:\.\d+)?|[a-zA-Z]|[^\s]", t):
        toks.append(m.group(0))
    return toks


def edit_distance(a, b):
    if not a:
        return len(b)
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i] + [0] * len(b)
        for j, y in enumerate(b, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y))
        prev = cur
    return prev[-1]


def struct_of(text: str):
    """关键结构命令的计数签名。"""
    return collections.Counter({
        "frac": text.count("\\frac"),
        "sqrt": text.count("\\sqrt"),
        "pow": text.count("^"),
        "sub": len(re.findall(r"_[a-zA-Z0-9]", text)),
    })


def _flip_vertical(png_bytes: bytes) -> bytes:
    """把 PNG 上下翻过来。

    权重是在倒的图上训的，问它正着的图等于为难它。
    """
    from io import BytesIO

    from PIL import Image

    img = Image.open(BytesIO(png_bytes))
    out = BytesIO()
    img.transpose(Image.FLIP_TOP_BOTTOM).save(out, format="PNG")
    return out.getvalue()


def ask_vlm(image_path: str, endpoint: str, max_tokens: int = 320, flip: bool = True):
    with open(image_path, "rb") as f:
        raw = f.read()
    if flip:
        raw = _flip_vertical(raw)
    b64 = base64.b64encode(raw).decode()
    payload = {
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": PROMPT},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64," + b64}},
        ]}],
        "temperature": 0,
        "max_tokens": max_tokens,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    req = urllib.request.Request(endpoint, data=json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as resp:
        out = json.loads(resp.read().decode())
    return (out["choices"][0]["message"].get("content") or "").strip()


def pick(rows, n_per):
    """每类各取 n_per 条，尽量少重复。"""
    buckets = {k: [] for k in CATS}
    for r in rows:
        for cat, test in CATS.items():
            if test(r["latex"]):
                buckets[cat].append(r)
    picked, seen = [], set()
    for cat, items in buckets.items():
        for r in items:
            if r["image"] in seen:
                continue
            seen.add(r["image"])
            picked.append((cat, r))
            if sum(1 for c, _ in picked if c == cat) >= n_per:
                break
    return picked


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="vlm", choices=["vlm"])
    ap.add_argument("--data", default=DATA)
    ap.add_argument("--endpoint", default=ENDPOINT)
    ap.add_argument("--n-per", type=int, default=12)
    ap.add_argument("--show", type=int, default=6)
    ap.add_argument("--no-flip", action="store_true",
                    help="图不上下翻（量正着的图；默认翻成权重训练时的方向）")
    args = ap.parse_args()

    rows = [json.loads(l) for l in open(args.data, encoding="utf-8") if l.strip()]
    picked = pick(rows, args.n_per)
    if not picked:
        print("没有样本")
        return

    stats = collections.defaultdict(lambda: {"n": 0, "exact": 0, "edit": 0.0, "struct": 0, "struct_n": 0})
    misses = []
    for i, (cat, r) in enumerate(picked, 1):
        try:
            out = ask_vlm(r["image"], args.endpoint, flip=not args.no_flip)
        except Exception as e:
            print(f"[{i}] 请求失败: {e}")
            out = ""
        truth = r["latex"]
        tt, ot = norm_tokens(truth), norm_tokens(out)
        ed = edit_distance(tt, ot)
        ts, os_ = struct_of(truth), struct_of(out)
        s_hit = all(os_[k] == v for k, v in ts.items())
        s = stats[cat]
        s["n"] += 1
        s["exact"] += 1 if tt == ot else 0
        s["edit"] += ed / max(len(tt), 1)
        s["struct"] += 1 if s_hit else 0
        s["struct_n"] += 1 if any(ts.values()) else 0
        print(f"[{i:3d}] {cat:5s} {'OK ' if tt == ot else '   '} "
              f"edit={ed}/{len(tt)}  真值: {truth[:70]}")
        print(f"       输出: {out[:70]!r}")
        if tt != ot:
            misses.append((cat, truth, out))

    print("\n=== 分层结果 ===")
    tot = {"n": 0, "exact": 0, "edit": 0.0, "struct": 0, "struct_n": 0}
    for cat, s in stats.items():
        for k in tot:
            tot[k] += s[k]
        print(f"  {cat:5s} n={s['n']:3d}  exact={s['exact']:3d} ({100*s['exact']/max(s['n'],1):5.1f}%)"
              f"  edit={s['edit']/max(s['n'],1):.3f}"
              f"  结构对={s['struct']}/{max(s['struct_n'],1)}")
    print(f"  合计  n={tot['n']:3d}  exact={tot['exact']:3d} ({100*tot['exact']/max(tot['n'],1):5.1f}%)"
          f"  edit={tot['edit']/max(tot['n'],1):.3f}"
          f"  结构对={tot['struct']}/{max(tot['struct_n'],1)}")

    if args.show:
        print("\n=== 错样 ===")
        for cat, truth, out in misses[:args.show]:
            print(f"  [{cat}] 真值: {truth}")
            print(f"         输出: {out}")


if __name__ == "__main__":
    main()

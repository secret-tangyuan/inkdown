# -*- coding: utf-8 -*-
"""用真实墨迹评估 App 默认后端：x 投影分割 + ONNX 符号分类。"""
import os, sys, glob, json, re
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw
sys.path.insert(0, 'tools')
sys.path.insert(0, 'models')
from inkml_parse import parse_inkml
from symbol_corpus import inkml_root, inkml_files
import xml.etree.ElementTree as ET

INKML = '{http://www.w3.org/2003/InkML}'
SIZE, PAD = 48, 4
GAP_RATIO = 0.18


def rasterize(strokes, size=SIZE, pad=PAD):
    pts = [p for s in strokes for p in s]
    if not pts:
        return None
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    w = max(maxx - minx, 1e-6); h = max(maxy - miny, 1e-6)
    scale = (size - 2 * pad) / max(w, h)
    img = Image.new('L', (size, size), 255)
    dr = ImageDraw.Draw(img)
    lw = max(1.4, size * 0.05)
    cx, cy = (minx + maxx) / 2, (miny + maxy) / 2

    def to_px(p):
        return (size / 2 + (p[0] - cx) * scale, size / 2 - (p[1] - cy) * scale)

    for s in strokes:
        if len(s) == 1:
            x, y = to_px(s[0])
            dr.ellipse([x - lw / 2, y - lw / 2, x + lw / 2, y + lw / 2], fill=0)
        else:
            dr.line([to_px(p) for p in s], fill=0, width=int(round(lw)), joint='curve')
    return np.asarray(img, np.float32) / 255.0


def group_by_x(strokes, gap_ratio=0.10):
    """与 packages/recognizer/src/segment.ts 同一套投影切分。"""
    if not strokes:
        return []
    boxes = []
    for s in strokes:
        pts = list(s)
        xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
        boxes.append((min(xs), max(xs), min(ys), max(ys)))
    heights = sorted(b[3] - b[2] for b in boxes)
    med_h = heights[len(heights) // 2] if heights else 0
    min_gap = max(4.0, med_h * gap_ratio)

    min_x = min(b[0] for b in boxes)
    max_x = max(b[1] for b in boxes)
    width = max(1, int(max_x - min_x) + 2)
    filled = [False] * width
    for b in boxes:
        for i in range(max(0, int(b[0] - min_x)), min(width, int(-(-(b[1] - min_x) // 1)))):
            filled[i] = True

    cuts = []
    run = -1
    for i in range(width):
        if not filled[i]:
            if run < 0:
                run = i
        elif run >= 0:
            if i - run >= min_gap:
                cuts.append(run)
            run = -1
    if run >= 0 and width - run >= min_gap:
        cuts.append(run)

    if not cuts:
        return [list(range(len(strokes)))]

    groups = {}
    for i, b in enumerate(boxes):
        centre = b[0] + (b[1] - b[0]) / 2 - min_x
        seg = 0
        while seg < len(cuts) and centre >= cuts[seg]:
            seg += 1
        groups.setdefault(seg, []).append(i)
    return [groups[k] for k in sorted(groups)]


def levenshtein(a, b):
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def similarity(a, b):
    if not a and not b:
        return 1.0
    return 1.0 - levenshtein(a, b) / max(len(a), len(b))


def norm(s):
    s = s.strip().replace('$', '').replace(' ', '')
    s = s.replace('\\times', 'x').replace('\\div', '/').replace('\\cdot', 'x')
    s = re.sub(r'\\frac\{([^{}]*)\}\{([^{}]*)\}', r'(\1)/(\2)', s)
    return s


def main():
    sess = ort.InferenceSession('models/out/symbols.onnx', providers=['CPUExecutionProvider'])
    labels = json.load(open('models/out/symbols.vocab.json', encoding='utf-8'))['labels']
    inp = sess.get_inputs()[0]

    root = inkml_root()
    holdout = [json.loads(l) for l in open('data/expr/arith-holdout.vlm.jsonl', encoding='utf-8')]
    by_name = {os.path.splitext(os.path.basename(r['image']))[0]: r for r in holdout}

    ok = seg_ok = n = 0
    sim = 0.0
    shown = 0
    for f in inkml_files(root, 'train'):
        key = os.path.splitext(os.path.basename(f))[0].replace(' ', '_')
        if key not in by_name:
            continue
        want = by_name[key]['latex']
        strokes, groups = parse_inkml(f)
        if not strokes:
            continue
        used = [strokes[r] for lb, refs in groups for r in refs if 0 <= r < len(strokes)]
        if not used:
            continue
        n += 1
        syms = group_by_x(used)
        if len(syms) == len(groups):
            seg_ok += 1
        pred = []
        for sym in syms:
            img = rasterize([used[i] for i in sym])
            if img is None:
                continue
            x = (1.0 - img)[None, None, :, :].astype(np.float32)
            logits = sess.run(None, {inp.name: x})[0][0]
            pred.append(labels[int(np.argmax(logits))])
        sim += similarity(norm(' '.join(pred)), norm(want))
        if norm(' '.join(pred)) == norm(want):
            ok += 1
        elif shown < 10:
            shown += 1
            print(f'  真: {want}\n  猜: {" ".join(pred)}')
    print(f'分割数与真值一致: {seg_ok}/{n} = {seg_ok/max(n,1):.3f}')
    print(f'端到端整式正确: {ok}/{n} = {ok/max(n,1):.3f}')
    print(f'字符级相似度均值: {sim/max(n,1):.3f}')


if __name__ == '__main__':
    main()

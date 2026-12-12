# -*- coding: utf-8 -*-
import os, sys, glob, json, re, time
import numpy as np
import onnxruntime as ort
sys.path.insert(0, 'tools')
sys.path.insert(0, 'models')
from inkml_parse import parse_inkml
from symbol_corpus import inkml_root, inkml_files
import xml.etree.ElementTree as ET
from PIL import Image, ImageDraw

INKML = '{http://www.w3.org/2003/InkML}'
SIZE, PAD, GAP = 48, 4, 0.18


def levenshtein(a, b):
    if a == b: return 0
    if not a: return len(b)
    if not b: return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def similarity(a, b):
    if not a and not b: return 1.0
    return 1.0 - levenshtein(a, b) / max(len(a), len(b))


def rasterize(strokes, size=SIZE, pad=PAD):
    pts = [p for s in strokes for p in s]
    if not pts: return None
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


def group_by_x(strokes, gap_ratio=GAP):
    if not strokes: return []
    boxes = []
    for s in strokes:
        pts = list(s)
        xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
        boxes.append((min(xs), max(xs), min(ys), max(ys)))
    heights = sorted(b[3] - b[2] for b in boxes)
    med = heights[len(heights) // 2] if heights else 0
    min_gap = max(4.0, med * gap_ratio)
    order = sorted(range(len(strokes)), key=lambda i: boxes[i][0])
    groups, cur, cur_box = [], [], None
    for i in order:
        b = boxes[i]
        if cur_box is None:
            cur = [i]; cur_box = list(b); continue
        if b[0] - cur_box[1] <= min_gap:
            cur.append(i)
            cur_box = [min(cur_box[0], b[0]), max(cur_box[1], b[1]), min(cur_box[2], b[2]), max(cur_box[3], b[3])]
        else:
            groups.append(cur); cur = [i]; cur_box = list(b)
    if cur: groups.append(cur)
    return groups


def norm(s):
    s = s.strip().replace('$', '').replace(' ', '')
    s = s.replace('\\times', 'x').replace('\\div', '/').replace('\\cdot', 'x')
    s = re.sub(r'\\frac\{([^{}]*)\}\{([^{}]*)\}', r'(\1)/(\2)', s)
    return s


def truth_latex(path):
    root = ET.parse(path).getroot()
    for ann in root.iter(INKML + 'annotation'):
        if ann.get('type') == 'truth':
            t = (ann.text or '').strip()
            return t[1:-1] if t.startswith('$') else t
    return None


def main():
    sess = ort.InferenceSession('models/out/symbols.onnx', providers=['CPUExecutionProvider'])
    labels = json.load(open('models/out/symbols.vocab.json', encoding='utf-8'))['labels']
    inp = sess.get_inputs()[0]
    root = inkml_root()
    ok = n = 0
    sim = 0.0
    for f in inkml_files(root, 'test'):
        want = truth_latex(f)
        strokes, groups = parse_inkml(f)
        if not want or not strokes: continue
        used = [strokes[r] for lb, refs in groups for r in refs if 0 <= r < len(strokes)]
        if not used: continue
        n += 1
        pred = []
        for sym in group_by_x(used):
            img = rasterize([used[i] for i in sym])
            if img is None: continue
            x = (1.0 - img)[None, None, :, :].astype(np.float32)
            pred.append(labels[int(np.argmax(sess.run(None, {inp.name: x})[0][0]))])
        g = norm(' '.join(pred))
        sim += similarity(g, norm(want))
        ok += (g == norm(want))
    print(f'整式完全正确: {ok}/{n} = {ok/max(n,1):.4f}')
    print(f'字符级相似度均值: {sim/max(n,1):.4f}')


if __name__ == '__main__':
    main()

# -*- coding: utf-8 -*-
"""对比训练用的 PIL 画法与 App 用的距离场画法，对同一批符号分类。"""
import os, sys, glob, json
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw
sys.path.insert(0, 'tools')
from inkml_parse import parse_inkml
from symbol_corpus import inkml_root, inkml_files

SIZE, PAD = 48, 4


def pil_raster(strokes, size=SIZE, pad=PAD):
    """训练脚本用的画法。"""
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


def dist_raster(strokes, size=SIZE, pad=PAD):
    """App 里 packages/recognizer/src/raster.ts 的画法（距离场）。"""
    pts = [p for s in strokes for p in s]
    if not pts:
        return None
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    w = max(maxx - minx, 1e-6); h = max(maxy - miny, 1e-6)
    scale = (size - 2 * pad) / max(w, h)
    cx, cy = (minx + maxx) / 2, (miny + maxy) / 2
    line_w = max(1.4, size * 0.05)
    half = line_w / 2

    def to_px(p):
        return (size / 2 + (p[0] - cx) * scale, size / 2 - (p[1] - cy) * scale)

    out = np.zeros((size, size), np.float32)
    mapped = [[to_px(p) for p in s] for s in strokes]
    for py in range(size):
        for px in range(size):
            x, y = px + 0.5, py + 0.5
            best = 1e18
            for st in mapped:
                if len(st) == 1:
                    d = np.hypot(x - st[0][0], y - st[0][1])
                    best = min(best, d)
                    continue
                for i in range(1, len(st)):
                    ax, ay = st[i - 1]; bx, by = st[i]
                    dx, dy = bx - ax, by - ay
                    l2 = dx * dx + dy * dy
                    t = 0 if l2 == 0 else max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / l2))
                    d = np.hypot(x - (ax + t * dx), y - (ay + t * dy))
                    best = min(best, d)
            if best <= half + 0.5:
                out[py, px] = min(1.0, max(0.0, half + 0.5 - best))
    return out


def main():
    sess = ort.InferenceSession('models/out/symbols.onnx', providers=['CPUExecutionProvider'])
    labels = json.load(open('models/out/symbols.vocab.json', encoding='utf-8'))['labels']
    inp = sess.get_inputs()[0]

    root = inkml_root()
    ok_pil = ok_dist = n = 0
    diff = 0
    for f in inkml_files(root, 'test')[:60]:
        strokes, groups = parse_inkml(f)
        if not groups:
            continue
        for lb, refs in groups[:4]:
            sub = [strokes[r] for r in refs if 0 <= r < len(strokes)]
            if not sub:
                continue
            n += 1
            a = pil_raster(sub)
            b = dist_raster(sub)
            # pil_raster 返回的是 PIL 原图（墨=0），要取反；dist_raster 已经是墨=1
            pa = labels[int(np.argmax(sess.run(None, {inp.name: (1 - a)[None, None]})[0][0]))]
            pb = labels[int(np.argmax(sess.run(None, {inp.name: b[None, None]})[0][0]))]
            ok_pil += (pa == lb)
            ok_dist += (pb == lb)
            diff += abs(float((1 - a).sum()) - float(b.sum()))
    print(f'符号数 {n}')
    print(f'PIL 画法(训练用)     准确率 {ok_pil}/{n} = {ok_pil/max(n,1):.3f}')
    print(f'距离场画法(App 用)   准确率 {ok_dist}/{n} = {ok_dist/max(n,1):.3f}')
    print(f'两种画法的墨量平均差 {diff/max(n,1):.1f}')


if __name__ == '__main__':
    main()

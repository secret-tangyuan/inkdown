# -*- coding: utf-8 -*-
import os, sys, glob
sys.path.insert(0, 'tools')
from inkml_parse import parse_inkml
from symbol_corpus import inkml_root, inkml_files
from PIL import Image, ImageDraw

def draw_strokes(strokes, size=48, pad=4):
    pts = [p for s in strokes for p in s]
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
    return img

root = inkml_root()
want = ['1', '|']
picks = {w: [] for w in want}
for f in inkml_files(root, 'train'):
    strokes, groups = parse_inkml(f)
    for lb, refs in groups:
        if lb in picks and len(picks[lb]) < 14:
            sub = [strokes[r] for r in refs if 0 <= r < len(strokes)]
            if sub:
                picks[lb].append(draw_strokes(sub))
    if all(len(v) >= 14 for v in picks.values()):
        break
rows = []
for w in want:
    imgs = picks[w]
    if not imgs:
        continue
    row = Image.new('L', (len(imgs) * 52, 52), 255)
    for i, im in enumerate(imgs):
        row.paste(im, (i * 52 + 2, 2))
    rows.append(row)
W = max(r.size[0] for r in rows); H = sum(r.size[1] for r in rows)
canvas = Image.new('L', (W, H), 255)
y = 0
for r in rows:
    canvas.paste(r, (0, y)); y += r.size[1]
canvas = canvas.resize((W * 2, H * 2), Image.LANCZOS)
canvas.save('shots/ones.png')
print('第一行是 1，第二行是 | ；已保存 shots/ones.png')

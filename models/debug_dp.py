# -*- coding: utf-8 -*-
"""把 DP 的切分结果画出来，肉眼定位问题。"""
import sys, glob, json
sys.path.insert(0, 'models')
sys.path.insert(0, 'tools')
import numpy as np
import onnxruntime as ort
from PIL import Image
from inkml_parse import parse_inkml
from symbol_corpus import inkml_root, inkml_files
from dp_segment import (make_line_map, clip_stroke, render_normalized,
                        candidate_cuts, score_segment)

sess = ort.InferenceSession('models/out/symbols.onnx', providers=['CPUExecutionProvider'])
labels = json.load(open('models/out/symbols.vocab.json', encoding='utf-8'))['labels']

root = inkml_root()
target = sys.argv[1] if len(sys.argv) > 1 else '9 - 7'
files = inkml_files(root, 'test')
ARITH = set('0123456789+-x/=().')

for f in files:
    try:
        strokes, groups = parse_inkml(f)
    except Exception:
        continue
    truth = ' '.join(lb for lb, _ in groups)
    if not set(truth.replace(' ', '')) <= ARITH:
        continue
    if truth != target:
        continue

    line = make_line_map(strokes)
    mapped = line['mapped']
    width = line['width']
    profile = np.zeros(width + 1, np.float32)
    for s in mapped:
        for p in s:
            xi = int(p[0])
            if 0 <= xi < width:
                profile[xi] += 1
    cuts = candidate_cuts(profile, 3)
    print('真值:', truth)
    print('候选切点:', cuts)
    print('列剖面:', ''.join('#' if v > 0 else '.' for v in profile[:120]))

    # 打印所有相邻切点对的打分，找出高分切点
    scored = []
    for a in range(len(cuts)):
        for b in range(a + 1, len(cuts)):
            i, j = cuts[a], cuts[b]
            if j - i < 4:
                continue
            segs = [c for c in (clip_stroke(s, i, j) for s in mapped) if len(c) >= 1]
            if not segs:
                continue
            r = score_segment(segs, sess, labels)
            if r:
                scored.append((r[0], i, j, r[1], r[2]))
    scored.sort(reverse=True)
    print('高分候选段:')
    for s, i, j, lab, conf in scored[:10]:
        print(f'  x[{i}:{j}] {lab!r} conf={conf:.3f} score={s:.2f}')

    # 整行渲染
    img = render_normalized([c for s in mapped for c in [s]] or [[]])
    if img is not None:
        Image.fromarray(((1.0 - img) * 255).astype(np.uint8)).resize((width * 3, 48 * 3)).save('shots/dp-line.png')
    # 每段渲染
    parts = []
    for i, j in zip(cuts[:-1], cuts[1:]):
        segs = [c for c in (clip_stroke(s, i, j) for s in mapped) if len(c) >= 1]
        si = render_normalized(segs) if segs else None
        if si is not None:
            parts.append(((1.0 - si) * 255).astype(np.uint8))
    if parts:
        strip = np.concatenate(parts, axis=1)
        Image.fromarray(strip).resize((strip.shape[1] * 3, 48 * 3)).save('shots/dp-segments.png')
    print('已保存 shots/dp-line.png 与 shots/dp-segments.png')
    break

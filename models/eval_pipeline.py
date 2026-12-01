# -*- coding: utf-8 -*-
"""端到端评测：真实分割 + ONNX 分类，量出整式准确率。

与浏览器端走完全相同的流程：横排笔画按 x 投影聚符号 → 归一化 48x48 → 分类。
"""
import os, sys, glob, json, argparse
import numpy as np
import onnxruntime as ort

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from train_symbols import parse_inkml, rasterize, SIZE, PAD


def group_by_x(strokes, gap_ratio=0.35):
    if not strokes:
        return []
    boxes = []
    for s in strokes:
        pts = list(s)
        xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
        boxes.append((min(xs), max(xs), min(ys), max(ys)))
    heights = sorted(b[3] - b[2] for b in boxes)
    med = heights[len(heights) // 2] if heights else 0
    min_gap = max(6.0, med * gap_ratio)
    order = sorted(range(len(strokes)), key=lambda i: boxes[i][0])
    groups = []
    cur = []
    cur_box = None
    for i in order:
        b = boxes[i]
        if cur_box is None:
            cur = [i]; cur_box = list(b); continue
        if b[0] - (cur_box[1]) <= min_gap:
            cur.append(i)
            cur_box = [min(cur_box[0], b[0]), max(cur_box[1], b[1]),
                       min(cur_box[2], b[2]), max(cur_box[3], b[3])]
        else:
            groups.append(cur); cur = [i]; cur_box = list(b)
    if cur:
        groups.append(cur)
    return groups


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--model', default='models/out/symbols.onnx')
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--all', action='store_true', help='评测全部样本（含上下标等复杂结构）')
    a = ap.parse_args()

    with open('models/out/symbols.vocab.json', encoding='utf-8') as f:
        meta = json.load(f)
    labels = meta['labels']

    sess = ort.InferenceSession(a.model, providers=['CPUExecutionProvider'])
    inp = sess.get_inputs()[0]
    size, pad = inp.shape[-1], meta['pad']

    root = 'data/raw/inkml/set-x'
    files = sorted(glob.glob(f'{root}/testing/*.inkml'))
    if a.limit:
        files = files[:a.limit]

    exact = 0
    sym_total = 0
    sym_ok = 0
    total = 0
    seg_match = 0
    failures = []
    ARITH = set('0123456789+-x/=().')
    for f in files:
        try:
            strokes, groups = parse_inkml(f)
        except Exception:
            continue
        if not strokes or not groups:
            continue
        truth = ' '.join(lb for lb, _ in groups)
        if not a.all and not set(truth.replace(' ', '')) <= ARITH:
            continue
        truth_count = len(groups)
        pred_tokens = []
        for sym in group_by_x(strokes):
            sub = [strokes[i] for i in sym]
            img = rasterize(sub, size=size, pad=pad)
            x = img[None, None, :, :].astype(np.float32)
            logits = sess.run(None, {inp.name: x})[0][0]
            k = int(np.argmax(logits))
            pred_tokens.append(labels[k])
            sym_total += 1
        pred = ' '.join(pred_tokens)
        total += 1
        if len(pred_tokens) == truth_count:
            seg_match += 1
        if pred == truth:
            exact += 1
        else:
            failures.append((os.path.basename(f), truth, pred))

    print(f'整式完全正确: {exact}/{total} = {exact/max(total,1):.4f}')
    print(f'分割符号数与真值个数一致: {seg_match}/{total} = {seg_match/max(total,1):.4f}')
    print('--- 前 12 条错误 ---')
    for name, truth, pred in failures[:12]:
        print(f'  {name}\n    真: {truth}\n    猜: {pred}')


if __name__ == '__main__':
    main()

# -*- coding: utf-8 -*-
"""基于分类器置信度的动态规划分割。

相邻符号在 x 方向经常重叠，固定阈值切不开；
改用"在哪切能让每一段都像某个符号"来反推切点。
切分目标同时考虑概率与区分度，避免把整行合并成一段。
"""
import json
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw

SIZE = 48
PAD = 4
MARGIN_WEIGHT = 0.6
SEGMENT_BONUS = 0.25


def make_line_map(strokes, height=SIZE, pad=PAD):
    """建立原笔迹坐标到行图像素坐标的映射。"""
    pts = [p for s in strokes for p in s]
    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    w = max(maxx - minx, 1e-6)
    h = max(maxy - miny, 1e-6)
    scale = (height - 2 * pad) / h
    width = max(16, int(w * scale) + 2 * pad)

    def to_img(p):
        # 只做缩放与平移，不翻转 y：竖直方向由 render_normalized 统一处理，
        # 两次翻转会让片段上下颠倒，模型完全认不出。
        return (pad + (p[0] - minx) * scale, (p[1] - miny) * scale)

    mapped = [[to_img(p) for p in s] for s in strokes]
    return {'mapped': mapped, 'width': width, 'height': height}


def clip_stroke(stroke, lo, hi):
    """截取落在 [lo, hi) 内的笔画片段，并补上边界交点。"""
    if not stroke:
        return []
    out = []
    prev = None
    for p in stroke:
        if lo <= p[0] < hi:
            if prev is not None and prev[0] < lo:
                out.append((lo, prev[1] + (p[1] - prev[1]) * (lo - prev[0]) / (p[0] - prev[0])))
            out.append(p)
        elif prev is not None and prev[0] < lo <= p[0]:
            y = prev[1] + (p[1] - prev[1]) * (lo - prev[0]) / (p[0] - prev[0])
            out.append((lo, y))
        prev = p
    return out


def render_normalized(strokes, size=SIZE, pad=PAD):
    """与训练脚本同样的画法：bbox 归一化居中，固定线宽。"""
    pts = [p for s in strokes for p in s]
    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    w = max(maxx - minx, 1e-6)
    h = max(maxy - miny, 1e-6)
    scale = (size - 2 * pad) / max(w, h)
    img = Image.new('L', (size, size), 255)
    dr = ImageDraw.Draw(img)
    lw = max(1.4, size * 0.05)
    cx, cy = (minx + maxx) / 2, (miny + maxy) / 2

    def to_px(p):
        dx = (p[0] - cx) * scale
        dy = (p[1] - cy) * scale
        return (size / 2 + dx, size / 2 - dy)

    for s in strokes:
        if len(s) == 1:
            x, y = to_px(s[0])
            dr.ellipse([x - lw / 2, y - lw / 2, x + lw / 2, y + lw / 2], fill=0)
        else:
            dr.line([to_px(p) for p in s], fill=0, width=int(round(lw)), joint='curve')
    return np.asarray(img, np.float32) / 255.0


def candidate_cuts(profile, min_gap=3):
    n = len(profile)
    cuts = [0]
    last = 0
    for x in range(1, n):
        if profile[x] <= 0.08 and x - last >= min_gap:
            cuts.append(x)
            last = x
    cuts.append(n)
    return cuts


def score_segment(strokes_seg, sess, labels):
    img = render_normalized(strokes_seg)
    if img is None:
        return None
    x = (1.0 - img)[None, None, :, :].astype(np.float32)
    logits = sess.run(None, {'input': x})[0][0]
    order = np.argsort(logits)[::-1]
    top = int(order[0])
    second = int(order[1]) if len(order) > 1 else top
    m = logits[order[0]]
    e = np.exp(logits - m)
    probs = e / e.sum()
    logp = float(np.log(max(probs[top], 1e-9)))
    margin = float(np.log(max(probs[top], 1e-9)) - np.log(max(probs[second], 1e-9)))
    return logp + MARGIN_WEIGHT * margin + SEGMENT_BONUS, labels[top], float(probs[top])


def segment_line(line, sess, labels, min_gap=3):
    mapped = line['mapped']
    width = line['width']
    profile = np.zeros(width + 1, np.float32)
    for s in mapped:
        for p in s:
            xi = int(p[0])
            if 0 <= xi < width:
                profile[xi] += 1
    cuts = candidate_cuts(profile, min_gap)

    best = [(-1e18, [], [])] * len(cuts)
    best[0] = (0.0, [], [])
    for jj in range(1, len(cuts)):
        j = cuts[jj]
        for ii in range(jj):
            i = cuts[ii]
            if j - i < 4:
                continue
            seg_strokes = []
            for s in mapped:
                clipped = clip_stroke(s, i, j)
                if len(clipped) >= 1:
                    seg_strokes.append(clipped)
            if not seg_strokes:
                continue
            res = score_segment(seg_strokes, sess, labels)
            if res is None:
                continue
            score, label, conf = res
            total = best[ii][0] + score
            if total > best[jj][0]:
                best[jj] = (total, best[ii][1] + [label], best[ii][2] + [conf])
    return best[-1][1], best[-1][2]

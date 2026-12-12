"""训练端的符号栅格化。

判定半径 0.75 像素、硬边 —— 与 `packages/recognizer/src/raster.ts` 是同一套画法，
训练与推理必须逐像素一致：改一端就要改另一端。
（推理那边改用软阈值把笔画撑粗一圈时，同一个模型的符号准确率从 97.0% 掉到 84.2%。）

这个模块单独放在 `tools/` 下、且不 import torch，是为了并行渲染时
子进程不必把整套 torch 拉起来 —— Windows 上 spawn 出来的每个子进程
都要自己 import 一遍，20 个就是 20 份。

`tools/build_corpus.py` 与 `models/cmp_raster.py` 也从这里取渲染，
保证它们画出来的图与训练时一致。
"""
import math
import random

import numpy as np

SIZE = 48
PAD = 4
# 判定半径，与 packages/recognizer/src/raster.ts 保持一致
REACH = 0.75


def render(strokes, size=SIZE, pad=PAD, angle=0.0, shear=0.0, scale=1.0, noise=0.0):
    """按 bbox 等比缩放居中，用距离场画硬边笔画。"""
    pts = [p for s in strokes for p in s]
    if len(pts) < 1:
        return np.zeros((size, size), np.float32)
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    w = max(maxx - minx, 1e-6)
    h = max(maxy - miny, 1e-6)
    inner = size - 2 * pad
    s = inner / max(w, h) * scale
    cx, cy = (minx + maxx) / 2, (miny + maxy) / 2
    rad = math.radians(angle)
    cos_a, sin_a = math.cos(rad), math.sin(rad)

    def to_px(p):
        dx = (p[0] - cx) * s
        dy = (p[1] - cy) * s
        dx = dx + dy * shear
        rx = dx * cos_a - dy * sin_a
        ry = dx * sin_a + dy * cos_a
        return (size / 2 + rx, size / 2 - ry)

    # 所有线段的端点一次性算好，之后用广播求点到线段的距离
    segs = []
    for st in strokes:
        mapped = [to_px(p) for p in st]
        if len(mapped) == 1:
            segs.append((np.float32(mapped[0][0]), np.float32(mapped[0][1]), np.float32(mapped[0][0]), np.float32(mapped[0][1]), True))
        else:
            for i in range(1, len(mapped)):
                ax, ay = mapped[i - 1]
                bx, by = mapped[i]
                segs.append((np.float32(ax), np.float32(ay), np.float32(bx), np.float32(by), False))
    if not segs:
        return np.zeros((size, size), np.float32)

    grid = (np.arange(size, dtype=np.float32) + np.float32(0.5)).astype(np.float32)
    gx = grid[None, :].astype(np.float64)
    gy = grid[:, None].astype(np.float64)
    best = np.full((size, size), 1e18, np.float64)
    for ax, ay, bx, by, is_point in segs:
        dx = np.float32(bx - ax)
        dy = np.float32(by - ay)
        l2 = dx * dx + dy * dy
        if is_point or l2 == 0:
            d = np.hypot(gx - ax, gy - ay).astype(np.float32)
        else:
            t = ((gx - ax) * dx + (gy - ay) * dy) / np.float32(l2)
            np.clip(t, np.float32(0.0), np.float32(1.0), out=t)
            d = np.hypot(gx - (ax + t * dx), gy - (ay + t * dy)).astype(np.float32)
        np.minimum(best, d, out=best)

    out = (best <= REACH).astype(np.float32)
    if noise > 0:
        out = np.clip(out + np.random.normal(0, noise, out.shape).astype(np.float32), 0, 1).astype(np.float32)
    return out.astype(np.float32)


def augment(strokes):
    return render(
        strokes,
        angle=random.uniform(-9, 9),
        shear=random.uniform(-0.18, 0.18),
        scale=random.uniform(0.85, 1.12),
        noise=random.uniform(0.0, 0.03),
    )


def render_worker(task):
    """并行渲染的一个任务。

    task 是 (序号, 笔画, 是否做增广)。每条样本自己定种子，
    渲染结果与开了几个进程无关 —— 同一个序号永远是同一张图。
    """
    idx, strokes, train = task
    random.seed(idx)
    np.random.seed(idx)
    return augment(strokes) if train else render(strokes)

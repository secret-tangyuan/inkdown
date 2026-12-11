# -*- coding: utf-8 -*-
"""把根号的笔画拆成钩与顶盖。

根号在 InkML 里是一个整组：一个记号既包含甩出去的钩，
也包含右边的顶盖。端侧的结构层把两者分开看 ——
钩单独出现时（顶盖没配上）分类器得能认出它是个根号，
所以训练集里要有一份"只有钩"的样本。

拆法：
- 顶盖是横着的那一笔（在整组的右上角）；
- 钩是甩出去的那几笔（在左边，竖直方向占大头）。
整组只有一笔时（大多数情况），一笔里先往下再往右，
按"转成水平"的地方下刀。
"""
import math


def _bbox(points):
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return min(xs), min(ys), max(xs), max(ys)


def split_radical(strokes):
    """返回 (钩的笔画, 顶盖的笔画)；拆不出来时返回 None。"""
    if not strokes:
        return None
    boxes = [_bbox(s) for s in strokes]

    # 多笔时：又宽又扁、在最上面的那一笔是顶盖
    if len(strokes) > 1:
        best = -1
        best_score = 0.0
        for i, (x0, y0, x1, y1) in enumerate(boxes):
            w = x1 - x0
            h = y1 - y0
            if w <= 0 or h <= 0:
                continue
            if w < 2 * h:
                continue
            # 顶盖在整组的右上角
            top = -y0
            score = w / (h + 1e-6)
            if score > best_score:
                best_score = score
                best = i
        if best >= 0:
            bar = [strokes[best]]
            hook = [s for i, s in enumerate(strokes) if i != best]
            if hook:
                return hook, bar

    # 一笔时：在转成水平的地方下刀
    s = strokes[0]
    if len(s) < 3:
        return None
    cut = None
    for i in range(1, len(s) - 1):
        ax, ay = s[i - 1]
        bx, by = s[i]
        cx, cy = s[i + 1]
        d1x, d1y = bx - ax, by - ay
        d2x, d2y = cx - bx, cy - by
        l1 = math.hypot(d1x, d1y)
        l2 = math.hypot(d2x, d2y)
        if l1 <= 0 or l2 <= 0:
            continue
        # 前一段斜着，后一段横着：这里就是钩与顶盖的接缝
        if abs(d2y) <= 0.45 * abs(d2x) and abs(d1y) > 0.45 * abs(d1x):
            cut = i
    if cut is None:
        return None
    hook = [s[:cut + 1]]
    bar = [s[cut:]]
    hx0, hy0, hx1, hy1 = _bbox(s[:cut + 1])
    bx0, by0, bx1, by1 = _bbox(s[cut:])
    gx0, gy0, gx1, gy1 = _bbox(s)
    # 钩要占住竖直方向的大头，顶盖要够宽
    if hy1 - hy0 < 0.35 * (gy1 - gy0):
        return None
    if bx1 - bx0 < 0.25 * (gx1 - gx0):
        return None
    if (hy1 - hy0) >= (bx1 - bx0) * 1.2:
        return None
    return hook, bar

# -*- coding: utf-8 -*-
"""生成"端上笔迹"的语料：鼠标/手指画出来的那种符号。

为什么要有这一份：

模型是拿钢笔手写训的 —— 语料里的加号是斜的、
竖的两头出头，笔画也细。端上画的是鼠标画的：
横平竖直、粗细一样、加号是个对称的十字。
**一个干干净净的十字加号，模型认成 ``\\pm``（实测 65% 对 15%）** ——
同一个形状抖上一点（±0.75 像素）就认对了（`+` 0.94）。

**语料指标看不见这个坑**：评测集也是那套钢笔手写，
加号那一类的准确率是好的 —— 掉的全是线上画的十字。

模板怎么画：

- 每类的笔画写在它自己的框里，**框的宽高比就是那个符号的天然比例**
  （括号是窄的，"1" 是一条线，"=" 是扁的）。
  比例错了，模型学到的是别的形状 —— 实测：画宽的括号被认成 ``\\lt``，
  真实的窄括号模型是认得出来的。
- 生成时按字高缩放，比例只抖 ±15%，笔画位置与整体斜度抖一点。
  抖的量按字高算，所以大字小字长得一样。
"""
import argparse
import json
import os
import random

# 每类一套笔画模板（坐标在类自己的框里，y 向下）。
# 一个笔画是一串点。
TEMPLATES: dict[str, list[list[tuple[float, float]]]] = {
    # 数字
    '0': [[(0.5, 0.0), (0.15, 0.15), (0.05, 0.5), (0.15, 0.85), (0.5, 1.0), (0.85, 0.85), (0.95, 0.5), (0.85, 0.15), (0.5, 0.0)]],
    '1': [[(0.5, 0.0), (0.5, 1.0)]],
    '2': [[(0.05, 0.2), (0.3, 0.0), (0.7, 0.05), (0.85, 0.3), (0.6, 0.55), (0.05, 1.0), (0.95, 1.0)]],
    '3': [[(0.1, 0.1), (0.55, 0.0), (0.85, 0.2), (0.6, 0.45), (0.85, 0.7), (0.6, 0.95), (0.1, 0.95)]],
    '4': [[(0.75, 0.0), (0.05, 0.7), (0.95, 0.7)], [(0.75, 0.0), (0.75, 1.0)]],
    '5': [[(0.9, 0.0), (0.15, 0.0), (0.1, 0.45), (0.55, 0.4), (0.85, 0.65), (0.6, 0.95), (0.1, 0.95)]],
    '6': [[(0.8, 0.0), (0.35, 0.15), (0.1, 0.5), (0.15, 0.85), (0.55, 1.0), (0.85, 0.8), (0.6, 0.55), (0.2, 0.6)]],
    '7': [[(0.05, 0.05), (0.95, 0.05), (0.45, 1.0)]],
    # "8" 是一笔连下来的两个圈（上圈先画完再下来画下圈）。
    # 拆成两笔的话，上半个圈单独看着像 s。
    '8': [[(0.55, 0.0), (0.22, 0.12), (0.18, 0.32), (0.50, 0.47), (0.85, 0.33), (0.88, 0.12), (0.55, 0.0),
           (0.18, 0.58), (0.18, 0.86), (0.55, 1.0), (0.88, 0.86), (0.88, 0.60), (0.50, 0.47)]],
    '9': [[(0.35, 0.12), (0.6, 0.05), (0.8, 0.2), (0.75, 0.42), (0.45, 0.48), (0.2, 0.35), (0.35, 0.12)],
          [(0.75, 0.42), (0.72, 0.7), (0.5, 0.95), (0.25, 1.0)]],
    # 运算符
    '+': [[(0.0, 0.5), (1.0, 0.5)], [(0.5, 0.0), (0.5, 1.0)]],
    '-': [[(0.0, 0.5), (1.0, 0.5)]],
    '=': [[(0.0, 0.28), (1.0, 0.28)], [(0.0, 0.72), (1.0, 0.72)]],
    '\\times': [[(0.0, 0.0), (1.0, 1.0)], [(1.0, 0.0), (0.0, 1.0)]],
    # 除号：上面一个点、中间一条横、下面一个点
    '\\div': [[(0.45, 0.12), (0.55, 0.2), (0.45, 0.28)],
               [(0.0, 0.5), (1.0, 0.5)],
               [(0.45, 0.72), (0.55, 0.8), (0.45, 0.88)]],
    # 括号：窄的。真实括号的宽高比约 0.2 ——
    # 拉宽了它就长得像 `<`（实测模板宽 0.9 时 20 条全被认成 \lt）。
    '(': [[(0.20, 0.0), (0.07, 0.22), (0.0, 0.5), (0.07, 0.78), (0.20, 1.0)]],
    ')': [[(0.0, 0.0), (0.13, 0.22), (0.20, 0.5), (0.13, 0.78), (0.0, 1.0)]],
    # 小数点不进这份语料：孤立地看，一个点就是一个实心圆 ——
    # 与一个极小的 "0" 分不开（实测 20 条全被认成 0）。
    # 端上的点靠几何先验认（相对整行字高很小、笔画又很少），
    # 不靠分类器 —— 语料里教不了这件事。
}


def make_sample(label: str, rng: random.Random) -> list[list[tuple[float, float]]]:
    """一个符号的样本：字高、比例、笔画位置与斜度都抖一点。"""
    template = TEMPLATES[label]
    height = rng.uniform(28, 110)

    # 模板自己的框：宽高比就是那个符号的天然比例
    pts = [p for stroke in template for p in stroke]
    tx0 = min(p[0] for p in pts)
    tx1 = max(p[0] for p in pts)
    ty0 = min(p[1] for p in pts)
    ty1 = max(p[1] for p in pts)
    tw = max(tx1 - tx0, 1e-6)
    th = max(ty1 - ty0, 1e-6)
    # 比例只抖 ±10%：字形比例是认符号的关键，不能乱抖
    # （十字抖成扁的或长的就变成 \pm 了 —— 那是加号的近邻形状）。
    width = height * (tw / th) * rng.uniform(0.9, 1.1)
    # 位置抖一点：手写的符号不会正好落在框里
    jitter = height * rng.uniform(0.0, 0.03)
    slant = rng.uniform(-0.06, 0.06)

    strokes: list[list[tuple[float, float]]] = []
    for stroke in template:
        out = []
        for x, y in stroke:
            px = (x - tx0) / tw * width + rng.uniform(-jitter, jitter)
            py = (y - ty0) / th * height + rng.uniform(-jitter, jitter)
            # 斜度：整体往一边歪一点（手写体常见的歪）
            px += slant * height * ((y - ty0) / th)
            out.append((px, py))
        strokes.append(out)
    return strokes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='data/raw/app-synth')
    ap.add_argument('--per-symbol', type=int, default=600)
    ap.add_argument('--seed', type=int, default=20261213)
    ap.add_argument('--test-ratio', type=float, default=0.1)
    args = ap.parse_args()

    rng = random.Random(args.seed)
    os.makedirs(args.out, exist_ok=True)
    train = open(os.path.join(args.out, 'train.jsonl'), 'w', encoding='utf-8')
    test = open(os.path.join(args.out, 'test.jsonl'), 'w', encoding='utf-8')

    total = 0
    for label in TEMPLATES:
        for i in range(args.per_symbol):
            strokes = make_sample(label, rng)
            row = {'label': label, 'strokes': [[[round(x, 2), round(y, 2)] for x, y in s] for s in strokes]}
            # 按符号切分：同一符号的样本分到两边，避免两边长得一样
            is_test = (i % 10) < int(args.test_ratio * 10)
            (test if is_test else train).write(json.dumps(row, ensure_ascii=False) + '\n')
            total += 1

    train.close()
    test.close()
    print(f'生成 {total} 条样本（{len(TEMPLATES)} 类）到 {args.out}')


if __name__ == '__main__':
    main()

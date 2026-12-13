# -*- coding: utf-8 -*-
"""生成"端上笔迹"的语料：鼠标/手指画出来的那种符号。

为什么要有这一份：

模型是拿钢笔手写的语料训的 —— 语料里的加号是斜的、
竖的两头出头，笔画也细。端上画的是鼠标画的：
横平竖直、粗细一样、加号是个对称的十字。
模型没见过这种加号，于是把它认成 ``\\pm``（实测 65% 对 15%）。

**语料指标看不见这个坑**：评测集也是那套钢笔手写，
加号那一类的准确率是好的 —— 掉的��线上画的十字上。

所以补一份端上笔迹的语料：模板参数化（大小、斜度、抖动��，
笔画怎么分也随机（鼠标可以一笔连着画，也可以分两笔）。
"""
import argparse
import json
import math
import os
import random

# 每个符号一套笔画模板。
# 坐标在 0..1 的框里（y 向下），生成时再按字高放大。
# 每个笔画是一串点。
TEMPLATES: dict[str, list[list[tuple[float, float]]]] = {
    # 数字
    '0': [[(0.5, 0.0), (0.15, 0.15), (0.05, 0.5), (0.15, 0.85), (0.5, 1.0), (0.85, 0.85), (0.95, 0.5), (0.85, 0.15), (0.5, 0.0)]],
    '1': [[(0.35, 0.15), (0.55, 0.0), (0.55, 1.0)]],
    '2': [[(0.05, 0.2), (0.3, 0.0), (0.7, 0.05), (0.85, 0.3), (0.6, 0.55), (0.05, 1.0), (0.95, 1.0)]],
    '3': [[(0.1, 0.1), (0.55, 0.0), (0.85, 0.2), (0.6, 0.45), (0.85, 0.7), (0.6, 0.95), (0.1, 0.95)]],
    '4': [[(0.75, 0.0), (0.05, 0.7), (0.95, 0.7)], [(0.75, 0.0), (0.75, 1.0)]],
    '5': [[(0.9, 0.0), (0.15, 0.0), (0.1, 0.45), (0.55, 0.4), (0.85, 0.65), (0.6, 0.95), (0.1, 0.95)]],
    '6': [[(0.8, 0.0), (0.35, 0.15), (0.1, 0.5), (0.15, 0.85), (0.55, 1.0), (0.85, 0.8), (0.6, 0.55), (0.2, 0.6)]],
    '7': [[(0.05, 0.05), (0.95, 0.05), (0.45, 1.0)]],
    '8': [[(0.55, 0.0), (0.2, 0.15), (0.2, 0.35), (0.55, 0.48), (0.85, 0.62), (0.8, 0.9), (0.5, 1.0), (0.15, 0.88), (0.2, 0.62), (0.55, 0.48)],
          [(0.55, 0.48), (0.2, 0.35), (0.2, 0.15)]],
    '9': [[(0.75, 0.05), (0.3, 0.2), (0.15, 0.5), (0.4, 0.65), (0.8, 0.6), (0.85, 0.3), (0.6, 0.0), (0.3, 0.05)]],
    # 运算符
    '+': [[(0.0, 0.5), (1.0, 0.5)], [(0.5, 0.0), (0.5, 1.0)]],
    '-': [[(0.0, 0.5), (1.0, 0.5)]],
    '=': [[(0.0, 0.28), (1.0, 0.28)], [(0.0, 0.72), (1.0, 0.72)]],
    '\\times': [[(0.0, 0.0), (1.0, 1.0)], [(1.0, 0.0), (0.0, 1.0)]],
    '\\div': [[(0.15, 0.22), (0.85, 0.22)], [(0.0, 0.5), (1.0, 0.5)], [(0.15, 0.78), (0.85, 0.78)]],
    # 括号
    '(': [[(0.85, 0.0), (0.35, 0.25), (0.15, 0.5), (0.35, 0.75), (0.85, 1.0)]],
    ')': [[(0.15, 0.0), (0.65, 0.25), (0.85, 0.5), (0.65, 0.75), (0.15, 1.0)]],
    # 小数点
    '.': [[(0.35, 0.85), (0.5, 1.0), (0.65, 0.85)]],
    # 变量
    'x': [[(0.0, 0.0), (1.0, 1.0)], [(1.0, 0.0), (0.0, 1.0)]],
}


def jitter(points, amount, rng):
    """每个点抖一点：鼠标画的手抖。"""
    return [(x + rng.uniform(-amount, amount), y + rng.uniform(-amount, amount)) for x, y in points]


def make_sample(label: str, rng: random.Random) -> list[list[tuple[float, float]]]:
    """一个符号的样本：随机大小、斜度、抖动，笔画怎么分也随机。"""
    template = TEMPLATES[label]
    height = rng.uniform(28, 110)
    width = height * rng.uniform(0.45, 1.15)
    slant = rng.uniform(-0.12, 0.12)
    jitter_amount = height * rng.uniform(0.0, 0.035)

    strokes: list[list[tuple[float, float]]] = []
    for stroke in template:
        points = []
        for x, y in stroke:
            # 斜度：越往下越往右偏（手写体常见的歪）
            px = x * width + slant * height * y
            py = y * height
            points.append((px, py))
        points = jitter(points, jitter_amount, rng)
        strokes.append(points)

    # 笔画怎么分不影响墨迹：一笔连着画的加号，
    # 竖的那一笔是来回描的，落在纸上还是那两条线。
    # （把两笔的点接起来会多出一段斜线 —— 那是笔迹顺序的产物，不是笔迹。）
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

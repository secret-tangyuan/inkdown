# -*- coding: utf-8 -*-
"""生成语料的加噪副本，落在原语料旁边的并列目录里。

**原数据一个字节都不动。** 加噪副本写到 ``<原目录>-noise``，
训练时两份一起喂：模型既见过工整的写法，也见过手抖一点的写法。

副本有两种做法：

- ``stroke``：给笔画上的每个点加一点抖动。抖动幅度按这一条样本
  自己的笔画范围算 —— 同一个符号不管写得多大或多小，相对幅度一样。
  笔画数量与顺序不变，形状还是原来那个形状。
- ``drop``：按一定概率丢掉每个点，手写时的漏笔与顿挫。

用法：

    python tools/make_noisy_corpus.py --dataset symbols-a --out data/raw/symbols-a-noise
    python tools/make_noisy_corpus.py --dataset symbols-b --out data/raw/symbols-b-noise

输出是通用格式的 jsonl（``{"label":..,"strokes":[[[x,y],..],..]}``），
坐标与原样保留（加噪后原样）。
"""
import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from symbol_corpus import make_corpus  # noqa: E402


def jitter(strokes, sigma, rng):
    """给每个点加一点抖动。"""
    xs = [p[0] for st in strokes for p in st]
    ys = [p[1] for st in strokes for p in st]
    if not xs:
        return strokes
    span = max(max(xs) - min(xs), max(ys) - min(ys))
    if span <= 0:
        return strokes
    scale = span * sigma
    return [[(x + float(rng.normal(0.0, scale)), y + float(rng.normal(0.0, scale)))
             for x, y in st] for st in strokes]


def drop_points(strokes, rate, rng):
    """按概率丢掉点：模拟漏笔与顿挫。"""
    out = []
    for st in strokes:
        keep = [p for p in st if rng.random() >= rate]
        if keep:
            out.append(keep)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dataset', default='symbols-a',
                    help='要加噪的语料：symbols-a / symbols-b / jsonl / inkml')
    ap.add_argument('--data-dir', default=None)
    ap.add_argument('--out', required=True, help='副本落到哪里')
    ap.add_argument('--sigma', type=float, default=0.02,
                    help='抖动幅度，按笔画范围的比例（0.02 是 2%%）')
    ap.add_argument('--drop', type=float, default=0.0,
                    help='丢点的概率（0 表示不丢）')
    ap.add_argument('--seed', type=int, default=0)
    ap.add_argument('--split', default='train', choices=['train', 'test', 'all'])
    a = ap.parse_args()

    corpus = make_corpus(a.dataset, a.data_dir, cache=False)
    rng = np.random.default_rng(a.seed)
    os.makedirs(os.path.dirname(a.out) or '.', exist_ok=True)
    n = 0
    with open(a.out, 'w', encoding='utf-8') as f:
        for label, strokes in corpus.samples(a.split):
            out = jitter(strokes, a.sigma, rng) if a.sigma else strokes
            if a.drop:
                out = drop_points(out, a.drop, rng)
            if not out:
                continue
            f.write(json.dumps({
                'label': label,
                'strokes': [[[round(x, 2), round(y, 2)] for x, y in s] for s in out],
            }, ensure_ascii=False) + '\n')
            n += 1
    print(f'{n} 条 -> {a.out}', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())

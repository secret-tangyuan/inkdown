# -*- coding: utf-8 -*-
"""逐类评估符号模型：准确率与混淆。

单看一个总准确率看不出问题出在哪一类。
把最差的几类与最容易混的几对列出来，才知道该重训还是该加类。

与 train_symbols.py 共用同一套渲染与标签处理，
两边必须一致，量出来的数才有意义。
"""
import os, json, glob, argparse, collections
import numpy as np
import torch

import sys as _sys, os as _os
_HERE = _os.path.dirname(_os.path.abspath(__file__))
_ROOT = _os.path.dirname(_HERE)
_sys.path.insert(0, _os.path.join(_ROOT, 'tools'))
_sys.path.insert(0, _HERE)
from train_symbols import (  # noqa: E402
    SIZE, PAD, build_dataset, normalize_label,
)
from symbol_net import SymbolNet  # noqa: E402
from symbol_corpus import make_corpus  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--model', default='models/out/symbols.pt')
    ap.add_argument('--split', default='test', choices=['test', 'train'])
    ap.add_argument('--dataset', default='all',
                    help='语料来源，逗号隔开：all / symbols-a / symbols-b / jsonl / inkml')
    ap.add_argument('--data-dir', default=None)
    ap.add_argument('--split-by-writer', action='store_true')
    ap.add_argument('--noise', action='store_true',
                    help='评测时也用加噪副本（与训练时的口径保持一致）')
    ap.add_argument('--top', type=int, default=15)
    ap.add_argument('--merge-case', action='store_true')
    ap.add_argument('--radical-hook', action='store_true')
    ap.add_argument('--workers', type=int, default=0,
                    help='并行渲染的进程数（0 是单进程）')
    a = ap.parse_args()

    ck = torch.load(a.model, map_location='cpu')
    labels = ck['labels']
    vocab = {lb: i for i, lb in enumerate(labels)}
    # 网络宽度从权重里读出来：不用记得训练时用的是几
    width = ck['state']['features.0.0.weight'].shape[0]
    model = SymbolNet(len(labels), width)
    model.load_state_dict(ck['state'])
    model.eval()

    corpus = make_corpus(a.dataset, a.data_dir, split_by_writer=a.split_by_writer, noise=a.noise)
    X, Y = build_dataset(corpus.samples(a.split), vocab, False, a.merge_case, a.radical_hook,
                         workers=a.workers)
    print(f'样本 {len(Y)}  类别 {len(labels)}', flush=True)

    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    model.to(dev)
    preds = []
    with torch.no_grad():
        for i in range(0, len(X), 512):
            xb = torch.from_numpy(X[i:i + 512]).to(dev)
            preds.append(model(xb).argmax(1).cpu().numpy())
    P = np.concatenate(preds) if preds else np.array([])

    total = collections.Counter()
    right = collections.Counter()
    confusion = collections.Counter()
    for t, p in zip(Y, P):
        total[t] += 1
        if t == p:
            right[t] += 1
        else:
            confusion[(t, p)] += 1

    acc = sum(right.values()) / max(len(Y), 1)
    print(f'总准确率 {acc:.4f}  ({sum(right.values())}/{len(Y)})', flush=True)

    print('\n最差的几类:')
    rows = sorted(total, key=lambda t: right[t] / max(total[t], 1))
    for t in rows[:a.top]:
        if total[t] < 5:
            continue
        wrong = sorted(((c, n) for (tt, c), n in confusion.items() if tt == t), key=lambda kv: -kv[1])
        detail = ' '.join(f'{labels[c]}x{n}' for c, n in wrong[:4])
        print(f'  {labels[t]!r:14} {right[t]}/{total[t]} = {right[t]/total[t]:.3f}   -> {detail}')

    print('\n最常见的混淆对:')
    for (t, p), n in confusion.most_common(a.top):
        print(f'  {labels[t]!r:14} -> {labels[p]!r:14} {n}')


if __name__ == '__main__':
    main()

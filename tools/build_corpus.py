# -*- coding: utf-8 -*-
"""把语料转成通用格式（jsonl），训练与评测就跟来源无关了。

一行一条样本：

    {"label": "x", "strokes": [[[12.5, 30.1], ...], ...]}

坐标按原样保留 —— 渲染那一层自己按包围盒归一化。
转出来的这份仍然是原来那份许可，
上游的共享条款对"改编后的数据库"照样生效。
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from symbol_corpus import make_corpus  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dataset', default='symbols-a',
                    help='语料来源，逗号隔开：symbols-a / symbols-b / jsonl / inkml')
    ap.add_argument('--data-dir', default=None)
    ap.add_argument('--out', default='data/corpus')
    ap.add_argument('--split-by-writer', action='store_true')
    a = ap.parse_args()

    corpus = make_corpus(a.dataset, a.data_dir, split_by_writer=a.split_by_writer)
    os.makedirs(a.out, exist_ok=True)
    print(f'语料：{corpus.describe()}', flush=True)
    for split in ('train', 'test'):
        path = os.path.join(a.out, f'{split}.jsonl')
        n = 0
        with open(path, 'w', encoding='utf-8') as f:
            for label, strokes in corpus.samples(split):
                f.write(json.dumps({
                    'label': label,
                    'strokes': [[[round(x, 2), round(y, 2)] for x, y in s] for s in strokes],
                }, ensure_ascii=False) + '\n')
                n += 1
        print(f'{split}: {n} 条 -> {path}', flush=True)


if __name__ == '__main__':
    main()

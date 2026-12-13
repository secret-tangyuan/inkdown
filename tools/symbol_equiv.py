"""导出"真值标签 → 模型能给出的标签"的对应表。

端侧模型的词表只有 91 个类（`models/out/symbols.vocab.json`），且有几个类
是合并过的：竖线 `|` 并进了 `1`，大写 `X P S V C Y F` 并进了小写。
语料真值写的是原样（`|`、`P`），模型只能吐 `1`、`p` ——
拿真值跟预测逐个比，这些是**永远比不上的**，算进分母只会虚低。

这份表把别名与合并规则从 `models/train_symbols.py` 里搬出来（不重抄一份），
写成 `models/out/symbols.equiv.json`，给评测脚本用。

    python tools/symbol_equiv.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'models'))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from train_symbols import CASE_MERGE, LABEL_ALIAS  # noqa: E402

VOCAB = os.path.join('models', 'out', 'symbols.vocab.json')
OUT = os.path.join('models', 'out', 'symbols.equiv.json')


def main():
    with open(VOCAB, encoding='utf-8') as fh:
        labels = json.load(fh)['labels']
    vocab = set(labels)

    # 别名先过一遍，再过大小写合并 —— 顺序跟训练时一致（normalize_label）
    aliases = {}
    for src in set(LABEL_ALIAS) | set(CASE_MERGE):
        dst = LABEL_ALIAS.get(src, src)
        dst = CASE_MERGE.get(dst, dst)
        aliases[src] = dst

    out = {
        'labels': labels,
        'aliases': aliases,
        # 真值标签 → 可接受的预测标签（模型能吐的那些）
        'accept': {},
    }
    for src in set(labels) | set(aliases):
        dst = aliases.get(src, src)
        if dst in vocab:
            out['accept'][src] = [dst]
        else:
            out['accept'][src] = []

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    print(f'{OUT}：{len(out["accept"])} 个真值标签，'
          f'其中 {sum(1 for v in out["accept"].values() if v)} 个能赢、'
          f'{sum(1 for v in out["accept"].values() if not v)} 个赢不了')


if __name__ == '__main__':
    main()

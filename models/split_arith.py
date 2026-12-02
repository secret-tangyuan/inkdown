# -*- coding: utf-8 -*-
"""把纯数字算式单独拆出来，留出一部分做评测，其余用于领域微调。"""
import json, re, random

def pure(latex):
    t = latex.replace('\\times', 'x').replace('\\div', '/').replace('\\cdot', 'x')
    return bool(re.fullmatch(r'[0-9+\-x/=().\s]+', t))

rows = [json.loads(l) for l in open('data/expr/train.vlm.jsonl', encoding='utf-8')]
arith = [r for r in rows if pure(r['latex'])]
random.seed(7)
random.shuffle(arith)
holdout, train = arith[:80], arith[80:]

for name, data in [('arith-train', train), ('arith-holdout', holdout)]:
    with open(f'data/expr/{name}.vlm.jsonl', 'w', encoding='utf-8') as f:
        for r in data:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')
    print(f'{name}: {len(data)} 条')
print('样例:', [r['latex'] for r in holdout[:6]])

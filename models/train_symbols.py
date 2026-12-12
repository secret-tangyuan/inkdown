# -*- coding: utf-8 -*-
"""符号分类模型训练。

渲染方式必须与端侧推理完全一致，否则模型认不出自己见过的笔迹：
端侧用距离场画硬边笔画，判定半径 0.75 像素。
这里用同样的规则渲染，并加入与手写相符的增广。

三件改进了旧脚本的事：

1. **平衡 softmax**（`--balanced`）：旧版按样本数学，
   "x" 有五千多样本、"\\times" 只有五百多，模型学到的其实是先验 ——
   乘号几乎全被认成字母 x。平衡 softmax 把先验从 logits 里减掉，
   形状能分开的地方就分开了。压太狠会走过头
   （alpha=1 时数字 0 被认成字母 o，整行作废），0.25 是试出来的。
2. **合并同形的类**（`--merge-case`）：大写 X 与小写 x 画得一模一样，
   分不开的类各占一份容量，全花在不可能的任务上。合成一个类腾出的容量
   花在能分开的符号上。顺带让变量名统一，代数式里 "x" 与 "X" 不再是两个东西。
3. **根号的钩单列一类**（`--radical-hook`）：根号在语料里是"钩 + 顶盖"一整组，
   而结构层把两者分开看 —— 顶盖没配上时钩会单独出现，
   分类器得能认出"这是个根号"，好让这一行走多模态复核。
"""
import os, json, glob, math, random, argparse, itertools, sys
import numpy as np
import torch
import torch.nn as nn

import sys as _sys, os as _os
_sys.path.insert(0, _os.path.join(_os.path.dirname(_os.path.dirname(os.path.abspath(__file__))), 'tools'))
_sys.path.insert(0, _os.path.join(_os.path.dirname(os.path.abspath(__file__))))
from radical_split import split_radical  # noqa: E402
from symbol_corpus import make_corpus  # noqa: E402

SIZE = 48
PAD = 4
# 竖线在算术里只能是数字 1；'1' 与 '|' 画法完全相同，
# 孤立分类时无法区分，合并成一个类避免误伤。
LABEL_ALIAS = {'|': '1'}
# 根号在 LaTeX 里写作 \sqrt{}（带花括号），词表里用的是 \sqrt。
LABEL_ALIAS['\\sqrt{}'] = '\\sqrt'
# 同一个记号，两套语料写法不一样 —— 不归一的话会拆成两个类，
# 同一个形状被分到两个标签上，分类器凭空多学一份。
LABEL_ALIAS['\\dots'] = '\\ldots'
LABEL_ALIAS['\\leqslant'] = '\\leq'
LABEL_ALIAS['\\geqslant'] = '\\geq'
LABEL_ALIAS['\\less'] = '\\lt'
LABEL_ALIAS['\\greater'] = '\\gt'
LABEL_ALIAS['<'] = '\\lt'
LABEL_ALIAS['>'] = '\\gt'
# 大小写同形：画法一模一样，分不开，合成一个类。
CASE_MERGE = {
    'X': 'x', 'P': 'p', 'S': 's', 'V': 'v', 'C': 'c', 'Y': 'y', 'F': 'f',
}
# 根号的钩：整组里的钩单独拿出来算一个样本
HOOK_LABEL = '\\radicalhook'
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


def normalize_label(lb, merge_case):
    lb = LABEL_ALIAS.get(lb, lb)
    if merge_case:
        lb = CASE_MERGE.get(lb, lb)
    return lb


def build_dataset(samples, vocab, train, merge_case=False, radical_hook=False):
    """samples 是 (标签, 笔画) 的可迭代对象。"""
    X, Y = [], []
    for lb, sub in samples:
        lb = normalize_label(lb, merge_case)
        if lb not in vocab or not sub:
            continue
        X.append(augment(sub) if train else render(sub))
        Y.append(vocab[lb])
        # 根号整组之外，钩单独算一份：顶盖没配上时钩会单独出现
        if radical_hook and lb == '\\sqrt' and HOOK_LABEL in vocab:
            split = split_radical(sub)
            if split is None:
                continue
            hook, _bar = split
            if not hook:
                continue
            X.append(augment(hook) if train else render(hook))
            Y.append(vocab[HOOK_LABEL])
    return np.stack(X)[:, None, :, :] if X else np.zeros((0, 1, SIZE, SIZE), np.float32), np.array(Y, np.int64)


class SymbolNet(nn.Module):
    def __init__(self, n_classes, width=32):
        super().__init__()
        def block(cin, cout):
            return nn.Sequential(
                nn.Conv2d(cin, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
                nn.Conv2d(cout, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
                nn.MaxPool2d(2),
            )
        self.features = nn.Sequential(block(1, width), block(width, width * 2), block(width * 2, width * 4))
        self.head = nn.Sequential(
            nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Dropout(0.25), nn.Linear(width * 4, n_classes))

    def forward(self, x):
        return self.head(self.features(x))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--epochs', type=int, default=14)
    ap.add_argument('--batch', type=int, default=256)
    ap.add_argument('--max-samples', type=int, default=0, help='只取前 N 条训练样本，0 是全要')
    ap.add_argument('--dataset', default='all',
                    help='语料来源，逗号隔开：all / symbols-a / symbols-b / jsonl / inkml，可写成 symbols-a=data/raw/symbols-a')
    ap.add_argument('--data-dir', default=None, help='语料目录；默认按来源各自的位置')
    ap.add_argument('--vocab-from', default=None,
                    help='从已有的 symbols.vocab.json 钉住词表；类数与顺序都一样，'
                         '才能用 --init-from 接着训')
    ap.add_argument('--split-by-writer', action='store_true',
                    help='按书写者切训练与评测：同一个人的字不跨两边')
    ap.add_argument('--out', default='models/out')
    ap.add_argument('--init-from', default=None,
                    help='从已有的 symbols.pt 接着训；词表必须与这次的一致')
    ap.add_argument('--seed', type=int, default=0)
    ap.add_argument('--width', type=int, default=32, help='第一层卷积的通道数')
    ap.add_argument('--balanced', action='store_true', help='平衡 softmax：把类别先验从 logits 里减掉')
    ap.add_argument('--balance-alpha', type=float, default=1.0,
                    help='先验减掉的力度：1 是全平衡，0.3 是只轻轻压一下先验')
    ap.add_argument('--merge-case', action='store_true', help='合并大小写同形的类')
    ap.add_argument('--radical-hook', action='store_true', help='给根号的钩单列一个类')
    a = ap.parse_args()

    corpus = make_corpus(a.dataset, a.data_dir, split_by_writer=a.split_by_writer)
    print(f'语料 {a.dataset}：{corpus.describe()}', flush=True)

    counts = {}
    for lb, c in corpus.label_counts('train').items():
        key = normalize_label(lb, a.merge_case)
        counts[key] = counts.get(key, 0) + c
    if a.radical_hook:
        counts[HOOK_LABEL] = counts.get('\\sqrt', 0)
    if a.vocab_from:
        # 词表钉死：跟上一个模型一模一样，类数与顺序都不变，
        # 才能用 --init-from 把它的权重接过来接着训
        # （分类头的输出维度就是类别数，词表变了就接不上）。
        labels = json.load(open(a.vocab_from, encoding='utf-8'))['labels']
        empty = [lb for lb in labels if counts.get(lb, 0) < 25]
        if empty:
            print(f'钉住的词表里有 {len(empty)} 个类这次没拿到足够的样本：'
                  f'{" ".join(empty[:10])}', flush=True)
    else:
        labels = sorted([lb for lb, c in counts.items() if c >= 25])
    vocab = {lb: i for i, lb in enumerate(labels)}
    print(f'类别 {len(labels)}', flush=True)

    random.seed(a.seed); np.random.seed(a.seed); torch.manual_seed(a.seed)
    print('构建训练集...', flush=True)
    train_samples = corpus.samples('train')
    if a.max_samples:
        train_samples = list(itertools.islice(train_samples, a.max_samples))
    Xtr, Ytr = build_dataset(train_samples, vocab, True, a.merge_case, a.radical_hook)
    print(f'训练样本 {len(Xtr)}', flush=True)
    print('构建测试集...', flush=True)
    Xte, Yte = build_dataset(corpus.samples('test'), vocab, False, a.merge_case, a.radical_hook)
    print(f'测试样本 {len(Yte)}', flush=True)

    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    model = SymbolNet(len(vocab), a.width).to(dev)
    if a.init_from:
        # 接着已有的微调权重往下训：换了语料但还想保留之前的本事时用。
        # 词表对不上就没法接权重（分类头的输出维度变了），直接停下来说清楚。
        ck = torch.load(a.init_from, map_location='cpu')
        if ck.get('labels') != labels:
            print('旧权重的词表与这次的不一样，接不上：'
                  f'旧 {len(ck.get("labels", []))} 类，新 {len(labels)} 类', flush=True)
            return 1
        model.load_state_dict(ck['state'])
        print(f'已从 {a.init_from} 接着训', flush=True)
    opt = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(
        opt, max_lr=3e-3, epochs=a.epochs,
        steps_per_epoch=math.ceil(len(Xtr) / a.batch))
    lossf = nn.CrossEntropyLoss()

    # 平衡 softmax：把各类在训练集里出现的频率当成先验，从 logits 里减掉，
    # 模型学到的就不再是"哪个类常见"，而是"哪个形状更像"。
    prior = np.zeros(len(vocab), np.float32)
    for i in range(len(Ytr)):
        prior[Ytr[i]] += 1
    prior = np.maximum(prior, 1.0)
    prior = prior / prior.sum()
    log_prior = torch.from_numpy(np.log(prior)).to(dev)
    log_prior = log_prior * (a.balance_alpha if a.balanced else 0.0)

    Xtr_t = torch.from_numpy(Xtr); Ytr_t = torch.from_numpy(Ytr)
    for ep in range(a.epochs):
        model.train()
        perm = torch.randperm(len(Xtr_t))
        total, correct, lsum = 0, 0, 0.0
        for i in range(0, len(perm), a.batch):
            idx = perm[i:i + a.batch]
            xb = Xtr_t[idx].to(dev); yb = Ytr_t[idx].to(dev)
            opt.zero_grad()
            out = model(xb)
            if a.balanced:
                loss = lossf(out + log_prior, yb)
            else:
                loss = lossf(out, yb)
            loss.backward()
            opt.step(); sched.step()
            lsum += loss.item() * len(idx)
            correct += (out.argmax(1) == yb).sum().item()
            total += len(idx)
        print(f'epoch {ep+1}/{a.epochs} loss {lsum/total:.4f} acc {correct/total:.4f}', flush=True)

    model.eval()
    model.to(dev)
    correct = 0
    with torch.no_grad():
        for i in range(0, len(Xte), 512):
            xb = torch.from_numpy(Xte[i:i + 512]).to(dev)
            yb = torch.from_numpy(Yte[i:i + 512]).to(dev)
            correct += (model(xb).argmax(1) == yb).sum().item()
    print(f'符号级测试准确率: {correct/max(len(Yte),1):.4f}  ({correct}/{len(Yte)})', flush=True)

    os.makedirs(a.out, exist_ok=True)
    torch.save({'state': model.state_dict(), 'labels': labels}, f'{a.out}/symbols.pt')
    # 导出要在 CPU 上做：dummy 输入在 CPU，模型留在 GPU 会报设备不一致
    model = model.to('cpu')
    dummy = torch.zeros(1, 1, SIZE, SIZE)
    torch.onnx.export(
        model, dummy, f'{a.out}/symbols.onnx',
        input_names=['input'], output_names=['logits'],
        dynamic_axes={'input': {0: 'n'}, 'logits': {0: 'n'}},
        opset_version=17, do_constant_folding=True, dynamo=False)
    with open(f'{a.out}/symbols.vocab.json', 'w', encoding='utf-8') as f:
        json.dump({'size': SIZE, 'pad': PAD, 'labels': labels}, f, ensure_ascii=False, indent=1)
    print(f'已导出 {a.out}/symbols.onnx 与词表', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())

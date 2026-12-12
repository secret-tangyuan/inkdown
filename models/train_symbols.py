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
import multiprocessing as mp
from collections import Counter
import numpy as np

import sys as _sys, os as _os
_sys.path.insert(0, _os.path.join(_os.path.dirname(_os.path.dirname(os.path.abspath(__file__))), 'tools'))
_sys.path.insert(0, _os.path.join(_os.path.dirname(os.path.abspath(__file__))))
from radical_split import split_radical  # noqa: E402
from symbol_corpus import make_corpus  # noqa: E402
# 渲染单独放在 tools/symbol_render.py：它与 packages/recognizer/src/raster.ts
# 是一对（两边必须逐像素一致），且不 import torch —— 并行渲染的子进程
# 只用它，不必把整套 torch 拉起来。
# torch 同理不进模块层：并行渲染的子进程（Windows 上是 spawn）
# 要把主模块重新 import 一遍。
from symbol_render import (  # noqa: E402
    SIZE, PAD, REACH, render, augment, render_worker,
)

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


def normalize_label(lb, merge_case):
    lb = LABEL_ALIAS.get(lb, lb)
    if merge_case:
        lb = CASE_MERGE.get(lb, lb)
    return lb


def build_dataset(samples, vocab, train, merge_case=False, radical_hook=False, cap=0, workers=0):
    """samples 是 (标签, 笔画) 的可迭代对象。

    cap 是每类最多取多少条（0 是全要）：语料里样本多的类能到几千条，
    少数类只有几十条 —— 不封顶的话，渲染的工夫全花在那几个大类上，
    内存也吃在它们身上。

    workers 是并行渲染的进程数（0 是单进程）。渲染是整条流水线上最慢的一段
    —— 逐段算距离场，纯 Python 循环，多核跑不满；开进程能把二十来分钟
    压到一两分钟。画出来的图与单进程一模一样（每个样本按序号定种子，
    跑几个进程都一样）。
    """
    items = []   # (词表下标, 笔画)
    per = Counter()
    for lb, sub in samples:
        lb = normalize_label(lb, merge_case)
        if lb not in vocab or not sub:
            continue
        if cap and per[lb] >= cap:
            continue
        per[lb] += 1
        items.append((vocab[lb], sub))
        # 根号整组之外，钩单独算一份：顶盖没配上时钩会单独出现
        if radical_hook and lb == '\\sqrt' and HOOK_LABEL in vocab:
            split = split_radical(sub)
            if split is None:
                continue
            hook, _bar = split
            if not hook:
                continue
            items.append((vocab[HOOK_LABEL], hook))

    if not items:
        return np.zeros((0, 1, SIZE, SIZE), np.float32), np.array([], np.int64)

    if workers > 1 and len(items) >= 256:
        tasks = [(i, strokes, train) for i, (_, strokes) in enumerate(items)]
        with mp.Pool(workers) as pool:
            imgs = pool.map(render_worker, tasks, chunksize=64)
    else:
        imgs = [augment(strokes) if train else render(strokes) for _, strokes in items]

    X = np.stack(imgs)[:, None, :, :]
    Y = np.array([y for y, _ in items], np.int64)
    return X, Y


def main():
    # torch 只在这里 import：并行渲染的子进程要把主模块重新 import 一遍，
    # 模块层 import torch 的话，每个子进程都得把整套 torch 拉起来。
    import torch
    import torch.nn as nn
    from symbol_net import SymbolNet

    ap = argparse.ArgumentParser()
    ap.add_argument('--epochs', type=int, default=14)
    ap.add_argument('--batch', type=int, default=256)
    ap.add_argument('--max-samples', type=int, default=0, help='只取前 N 条训练样本，0 是全要')
    ap.add_argument('--max-per-class', type=int, default=0,
                    help='每类最多取多少条（0 是全要）；语料里大类几千条、小类几十条，'
                         '不封顶的话渲染工夫与内存都花在大类上')
    ap.add_argument('--max-test-per-class', type=int, default=0,
                    help='评测集里每类最多取多少条（0 是全要）')
    ap.add_argument('--dataset', default='all',
                    help='语料来源，逗号隔开：all / symbols-a / symbols-b / jsonl / inkml，可写成 symbols-a=data/raw/symbols-a')
    ap.add_argument('--data-dir', default=None, help='语料目录；默认按来源各自的位置')
    ap.add_argument('--vocab-from', default=None,
                    help='从已有的 symbols.vocab.json 钉住词表；类数与顺序都一样，'
                         '才能用 --init-from 接着训')
    ap.add_argument('--split-by-writer', action='store_true',
                    help='按书写者切训练与评测：同一个人的字不跨两边')
    ap.add_argument('--noise', action='store_true',
                    help='把加噪副本与原样并列着训：模型既见过工整的写法，'
                         '也见过手抖一点的写法。原数据一个字节都不动。')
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
    ap.add_argument('--workers', type=int, default=0,
                    help='并行渲染的进程数（0 是单进程）；渲染是整条流水线最慢的一段，'
                         '多进程能把二十来分钟压到一两分钟，画出来的图一模一样')
    a = ap.parse_args()

    corpus = make_corpus(a.dataset, a.data_dir, split_by_writer=a.split_by_writer, noise=a.noise)
    print(f'语料 {a.dataset}：{corpus.describe()}', flush=True)

    counts = {}
    if a.vocab_from:
        # 词表钉死：跟上一个模型一模一样，类数与顺序都不变，
        # 才能用 --init-from 把它的权重接过来接着训
        # （分类头的输出维度就是类别数，词表变了就接不上）。
        # 类数已经定死了，就不必先把整个语料数一遍 ——
        # 那一步要把几十万条样本全解析出来，白花半分钟。
        labels = json.load(open(a.vocab_from, encoding='utf-8'))['labels']
    else:
        for lb, c in corpus.label_counts('train').items():
            key = normalize_label(lb, a.merge_case)
            counts[key] = counts.get(key, 0) + c
        if a.radical_hook:
            counts[HOOK_LABEL] = counts.get('\\sqrt', 0)
        labels = sorted([lb for lb, c in counts.items() if c >= 25])
    vocab = {lb: i for i, lb in enumerate(labels)}
    print(f'类别 {len(labels)}', flush=True)

    random.seed(a.seed); np.random.seed(a.seed); torch.manual_seed(a.seed)
    print('构建训练集...', flush=True)
    train_samples = corpus.samples('train')
    if a.max_samples:
        train_samples = list(itertools.islice(train_samples, a.max_samples))
    Xtr, Ytr = build_dataset(train_samples, vocab, True, a.merge_case, a.radical_hook,
                             a.max_per_class, workers=a.workers)
    print(f'训练样本 {len(Xtr)}', flush=True)
    if a.vocab_from:
        # 钉住词表时没先把语料数一遍，用实际拿到的样本数报一下
        got = Counter(Ytr.tolist())
        empty = [lb for lb in labels if got.get(vocab[lb], 0) < 25]
        if empty:
            print(f'钉住的词表里有 {len(empty)} 个类这次没拿到足够的样本：'
                  f'{" ".join(empty[:10])}', flush=True)
    print('构建测试集...', flush=True)
    Xte, Yte = build_dataset(corpus.samples('test'), vocab, False, a.merge_case, a.radical_hook,
                             a.max_test_per_class or a.max_per_class, workers=a.workers)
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
    # 整个训练集放进显存：每个 batch 就不用再从内存往显卡搬一遍。
    # 放不下就留在内存里（randperm 仍在 CPU 上出，两边的顺序一样）。
    on_gpu = dev == 'cuda' and Xtr_t.nbytes < 2 * 1024 ** 3
    if on_gpu:
        Xtr_t = Xtr_t.to(dev); Ytr_t = Ytr_t.to(dev)
    for ep in range(a.epochs):
        model.train()
        perm = torch.randperm(len(Xtr_t))
        total, correct, lsum = 0, 0, 0.0
        for i in range(0, len(perm), a.batch):
            idx = perm[i:i + a.batch]
            if on_gpu:
                idx = idx.to(dev)
                xb = Xtr_t[idx]; yb = Ytr_t[idx]
            else:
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
    torch.save({'state': model.state_dict(), 'labels': labels, 'width': a.width},
               f'{a.out}/symbols.pt')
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

# -*- coding: utf-8 -*-
"""符号分类模型训练。

渲染方式必须与端侧推理完全一致，否则模型认不出自己见过的笔迹：
端侧用距离场画硬边笔画，判定半径 0.75 像素。
这里用同样的规则渲染，并加入与手写相符的增广。
"""
import os, json, glob, math, random, argparse
import numpy as np
import torch
import torch.nn as nn

import sys as _sys, os as _os
_sys.path.insert(0, _os.path.join(_os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))), 'tools'))
from inkml_parse import parse_inkml  # noqa: E402

SIZE = 48
PAD = 4
# 竖线在算术里只能是数字 1；InkML 的 '1' 与 '|' 画法完全相同，
# 孤立分类时无法区分，合并成一个类避免误伤。
LABEL_ALIAS = {'|': '1'}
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


def build_dataset(files, vocab, train):
    X, Y = [], []
    for f in files:
        try:
            strokes, groups = parse_inkml(f)
        except Exception:
            continue
        if not strokes or not groups:
            continue
        for lb, refs in groups:
            lb = LABEL_ALIAS.get(lb, lb)
            if lb not in vocab:
                continue
            valid = [r for r in refs if 0 <= r < len(strokes)]
            if not valid:
                continue
            sub = [strokes[r] for r in valid]
            X.append(augment(sub) if train else render(sub))
            Y.append(vocab[lb])
    return np.stack(X)[:, None, :, :] if X else np.zeros((0, 1, SIZE, SIZE), np.float32), np.array(Y, np.int64)


class SymbolNet(nn.Module):
    def __init__(self, n_classes):
        super().__init__()
        def block(cin, cout):
            return nn.Sequential(
                nn.Conv2d(cin, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
                nn.Conv2d(cout, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
                nn.MaxPool2d(2),
            )
        self.features = nn.Sequential(block(1, 32), block(32, 64), block(64, 128))
        self.head = nn.Sequential(
            nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Dropout(0.25), nn.Linear(128, n_classes))

    def forward(self, x):
        return self.head(self.features(x))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--epochs', type=int, default=14)
    ap.add_argument('--batch', type=int, default=256)
    ap.add_argument('--max-files', type=int, default=0)
    ap.add_argument('--out', default='models/out')
    a = ap.parse_args()

    root = 'data/raw/inkml/set-x'
    train_files = sorted(glob.glob(f'{root}/training/*/*.inkml'))
    test_files = sorted(glob.glob(f'{root}/testing/*.inkml'))
    if a.max_files:
        train_files = train_files[:a.max_files]

    counts = {}
    for f in train_files:
        try:
            _, groups = parse_inkml(f)
        except Exception:
            continue
        for lb, _ in groups:
            lb = LABEL_ALIAS.get(lb, lb)
            counts[lb] = counts.get(lb, 0) + 1
    labels = sorted([lb for lb, c in counts.items() if c >= 25])
    vocab = {lb: i for i, lb in enumerate(labels)}
    print(f'类别 {len(labels)}', flush=True)

    random.seed(0); np.random.seed(0); torch.manual_seed(0)
    print('构建训练集...', flush=True)
    Xtr, Ytr = build_dataset(train_files, vocab, True)
    print(f'训练样本 {len(Xtr)}', flush=True)
    print('构建测试集...', flush=True)
    Xte, Yte = build_dataset(test_files, vocab, False)
    print(f'测试样本 {len(Xte)}', flush=True)

    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    model = SymbolNet(len(vocab)).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(
        opt, max_lr=3e-3, epochs=a.epochs,
        steps_per_epoch=math.ceil(len(Xtr) / a.batch))
    lossf = nn.CrossEntropyLoss()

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
    print(f'符号级测试准确率: {correct/max(len(Xte),1):.4f}  ({correct}/{len(Xte)})', flush=True)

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


if __name__ == '__main__':
    main()






# -*- coding: utf-8 -*-
"""在 InkML 真实手写上训练符号分类器，导出 ONNX。

分割与识别在浏览器端完成：横排笔画按 x 投影聚成符号后，
逐个裁剪归一化成 48x48 送进这个模型。
"""
import os, re, json, glob, math, random, argparse
import xml.etree.ElementTree as ET
import numpy as np
import torch
import torch.nn as nn
from PIL import Image, ImageDraw

INKML = '{http://www.w3.org/2003/InkML}'
SIZE = 48
PAD = 4


def parse_inkml(path):
    root = ET.parse(path).getroot()
    strokes = []
    for tr in root.iter(INKML + 'trace'):
        nums = [float(v) for v in re.split(r'[\s,]+', (tr.text or '').strip()) if v not in ('', '-')]
        strokes.append(list(zip(nums[0::2], nums[1::2])))
    groups = []

    def walk(node):
        views = node.findall(INKML + 'traceView')
        if views:
            refs = []
            for v in views:
                ref = v.get('traceDataRef')
                if ref is not None:
                    try:
                        refs.append(int(ref))
                    except ValueError:
                        pass
            label = ''
            for ann in node.findall(INKML + 'annotation'):
                if ann.get('type') == 'truth':
                    label = (ann.text or '').strip()
                    break
            if refs and label:
                groups.append((label, refs))
            return
        for child in node.findall(INKML + 'traceGroup'):
            walk(child)

    for tg in root.findall(INKML + 'traceGroup'):
        walk(tg)
    return strokes, groups


def rasterize(strokes, size=SIZE, pad=PAD, angle=0.0, shear=0.0, scale=1.0, noise=0.0):
    """把笔画渲染成 size x size 的灰度图，bbox 归一化并居中。"""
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

    img = Image.new('L', (size, size), 255)
    dr = ImageDraw.Draw(img)
    lw = max(1.4, size * 0.05)
    for st in strokes:
        if len(st) == 1:
            x, y = to_px(st[0])
            dr.ellipse([x - lw / 2, y - lw / 2, x + lw / 2, y + lw / 2], fill=0)
        else:
            dr.line([to_px(p) for p in st], fill=0, width=int(round(lw)), joint='curve')
    a = np.asarray(img, np.float32) / 255.0
    a = 1.0 - a
    if noise > 0:
        a = np.clip(a + np.random.normal(0, noise, a.shape), 0, 1)
    return a.astype(np.float32)


def augment(strokes):
    return rasterize(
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
            if lb not in vocab:
                continue
            valid = [r for r in refs if 0 <= r < len(strokes)]
            if not valid:
                continue
            sub = [strokes[r] for r in valid]
            X.append(augment(sub) if train else rasterize(sub))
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
            counts[lb] = counts.get(lb, 0) + 1
    labels = sorted([lb for lb, c in counts.items() if c >= 25])
    vocab = {lb: i for i, lb in enumerate(labels)}
    print(f'类别 {len(labels)}: {labels}', flush=True)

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
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=3e-3, epochs=a.epochs, steps_per_epoch=math.ceil(len(Xtr)/a.batch))
    lossf = nn.CrossEntropyLoss()

    Xtr_t = torch.from_numpy(Xtr); Ytr_t = torch.from_numpy(Ytr)
    for ep in range(a.epochs):
        model.train()
        perm = torch.randperm(len(Xtr_t))
        total, correct, lsum = 0, 0, 0.0
        for i in range(0, len(perm), a.batch):
            idx = perm[i:i+a.batch]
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
    correct = 0
    with torch.no_grad():
        for i in range(0, len(Xte), 512):
            xb = torch.from_numpy(Xte[i:i+512]).to(dev)
            yb = torch.from_numpy(Yte[i:i+512]).to(dev)
            correct += (model(xb).argmax(1) == yb).sum().item()
    print(f'符号级测试准确率: {correct/max(len(Xte),1):.4f}  ({correct}/{len(Xte)})', flush=True)

    os.makedirs('models/out', exist_ok=True)
    torch.save({'state': model.state_dict(), 'labels': labels}, 'models/out/symbols.pt')
    dummy = torch.zeros(1, 1, SIZE, SIZE)
    torch.onnx.export(
        model, dummy, 'models/out/symbols.onnx',
        input_names=['input'], output_names=['logits'],
        dynamic_axes={'input': {0: 'n'}, 'logits': {0: 'n'}},
        opset_version=17, do_constant_folding=True, dynamo=False)
    with open('models/out/symbols.vocab.json', 'w', encoding='utf-8') as f:
        json.dump({'size': SIZE, 'pad': PAD, 'labels': labels}, f, ensure_ascii=False, indent=1)
    print('已导出 models/out/symbols.onnx 与词表', flush=True)


if __name__ == '__main__':
    main()

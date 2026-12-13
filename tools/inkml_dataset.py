# -*- coding: utf-8 -*-
"""把 InkML 轨迹渲染成图像，导出整式级标注（符号级为可选）。"""
import os, re, json, glob, argparse
import xml.etree.ElementTree as ET
from PIL import Image, ImageDraw

INKML = '{http://www.w3.org/2003/InkML}'


from inkml_parse import parse_inkml  # noqa: E402  统一解析，避免各处重复实现
from symbol_corpus import inkml_root, inkml_files  # noqa: E402


def render(strokes, height=64, pad=6, width_cap=1024, flip=True):
    """把笔画渲染成灰度图。

    **flip 是历史包袱**：InkML 语料本身是屏幕坐标（y 向下），
    这里的翻转让 `data/expr/` 里那批训练图全是倒的 ——
    多模态后端也跟着翻，两边才对得上（见 vlm/backend.ts 的 LEGACY_FLIP_Y）。
    要改成正的：重新渲染训练图 + 重新微调 + 两处都不翻。
    """
    pts = [p for s in strokes for p in s]
    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    w = max(maxx - minx, 1e-6)
    h = max(maxy - miny, 1e-6)
    scale = (height - 2 * pad) / h
    img_w = min(width_cap, max(16, int(w * scale) + 2 * pad))
    img_h = height
    img = Image.new('L', (img_w, img_h), 255)
    dr = ImageDraw.Draw(img)
    # 线宽按目标像素固定，不能跟随源坐标缩放，否则小尺寸样本会被涂满
    lw = max(1.6, height * 0.028)

    def to_px(p):
        x = pad + (p[0] - minx) * (img_w - 2 * pad) / w
        y = (img_h - pad - (p[1] - miny) * scale) if flip else (pad + (p[1] - miny) * scale)
        return (x, y)

    for s in strokes:
        if len(s) == 1:
            x, y = to_px(s[0])
            dr.ellipse([x - lw / 2, y - lw / 2, x + lw / 2, y + lw / 2], fill=0)
        else:
            dr.line([to_px(p) for p in s], fill=0, width=int(round(lw)), joint='curve')
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--symbols', action='store_true', help='同时导出符号级图像')
    ap.add_argument('--height', type=int, default=128)
    a = ap.parse_args()

    root = inkml_root()
    out_expr = 'data/expr'
    os.makedirs(out_expr, exist_ok=True)
    splits = {
        'train': inkml_files(root, 'train'),
        'test': inkml_files(root, 'test'),
    }
    stats = {}
    for split, files in splits.items():
        expr_dir = os.path.join(out_expr, split)
        os.makedirs(expr_dir, exist_ok=True)
        records = []
        for i, f in enumerate(files):
            try:
                strokes, groups = parse_inkml(f)
            except Exception:
                continue
            if not strokes or not groups:
                continue
            valid = [(lb, [r for r in refs if 0 <= r < len(strokes)]) for lb, refs in groups]
            valid = [(lb, refs) for lb, refs in valid if refs and lb]
            if not valid:
                continue
            name = os.path.splitext(os.path.basename(f))[0].replace(' ', '_') + '.png'
            path = os.path.join(expr_dir, name)
            if not os.path.exists(path):
                img = render([strokes[r] for _, refs in valid for r in refs], height=a.height)
                if img is None:
                    continue
                img.save(path)
            records.append({
                'image': f'{split}/{name}',
                'label': ' '.join(lb for lb, _ in valid),
                'source': os.path.basename(f),
            })
            if a.symbols:
                for si, (lb, refs) in enumerate(valid):
                    d = os.path.join('data/symbols', lb.replace('/', '_'))
                    os.makedirs(d, exist_ok=True)
                    sp = os.path.join(d, f'{os.path.splitext(name)[0]}_{si}.png')
                    if not os.path.exists(sp):
                        simg = render([strokes[r] for r in refs], height=48, width_cap=160)
                        if simg is not None:
                            simg.save(sp)
            if (i + 1) % 1000 == 0:
                print(f'{split}: {i+1}/{len(files)}', flush=True)
        with open(os.path.join(out_expr, f'{split}.jsonl'), 'w', encoding='utf-8') as fh:
            for r in records:
                fh.write(json.dumps(r, ensure_ascii=False) + '\n')
        stats[split] = len(records)
        print(f'{split}: {len(records)} 条', flush=True)
    print(json.dumps(stats, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()

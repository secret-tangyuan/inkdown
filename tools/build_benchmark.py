# -*- coding: utf-8 -*-
r"""重建同源的分层评测基准。

**为什么重造。** 现有的两套评测数据都有毛病：

- `models/export_eval_data.py` 只导横排四则（`\frac`、`\sqrt`、`^`、`_` 一条都没有），
  结构层在这个语料上量不出任何东西；
- `data/expr/test.jsonl` 与 `test.vlm.jsonl` 的图片路径全部指向 train 目录
  （671/670 条），标注却来自 test 集 —— 图与标注不是一回事。

**这个脚本的规矩。** 每一遍里，图与标注从同一份笔画生成：
先解析 InkML（笔画 + 分组标签 + LaTeX 真值），把笔画存进记录，
再**用存进记录的那份笔画**渲染 PNG。所以图与标注不可能对不上。

产出（默认写到 `data/bench/`）：

    dev.json / test.json        记录：笔画、符号真值（标签 + 笔画区间）、LaTeX、结构签名
    dev.vlm.jsonl / test.vlm.jsonl   给多模态用：图路径 + LaTeX
    images/<split>/*.png        行图（128 高，与 VLM 后端的渲染一致）

分层标签（一条可以同时属于几类）：

    frac   LaTeX 里有 \\frac
    sqrt   LaTeX 里有 \\sqrt
    script LaTeX 里有 ^ 或 _
    plain  上面三类都没有
    long   符号数 >= 14

用法：

    python tools/build_benchmark.py               # 全量
    python tools/build_benchmark.py --limit 200   # 试跑
    python tools/build_benchmark.py --no-images   # 不出图
"""
import argparse
import glob
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

sys.path.insert(0, 'tools')
from inkml_dataset import render
from inkml_orientation import orientation_of, to_screen
from inkml_parse import parse_inkml
from symbol_corpus import inkml_tree_root, split_shape

INKML = '{http://www.w3.org/2003/InkML}'

OUT_DIR = 'data/bench'
# 行图的高度：与 recognizer 的 VLM 后端一致（vlm/backend.ts 的 renderHeight）
IMAGE_HEIGHT = 128
# 一行里符号数到这个数就算长表达式（长式子是切分崩掉的重灾区）
LONG_SYMBOLS = 14


# ---------------------------------------------------------------- 语料发现


def discover(root):
    """找出语料文件与它的划分。

    目录名按**形状**认，不认死某个发布包的原始目录名：
    名字像 train 开头的是训练集，像 test / valid 开头的是测试集。
    路径里哪一层出现了测试形状，整条就算测试样本。

    只有笔迹没有真值的那份（不带真值标注的目录）解析不出真值，
    会被 sample_of 丢掉。
    """
    out = []
    for path in sorted(glob.glob(os.path.join(root, '**', '*.inkml'), recursive=True)):
        rel = os.path.relpath(path, root)
        parts = rel.replace('\\', '/').split('/')
        split = 'test' if any(split_shape(p) == 'test' for p in parts) else 'dev'
        out.append((path, split))
    return out


# ---------------------------------------------------------------- 解析


def root_truth(path):
    """文件级真值：根节点直挂的 truth 标注（LaTeX）。

    没有根级标注就退而取最长的那个 ——
    有些文件把 LaTeX 放在别处，长的那个才是整式的真值。
    """
    try:
        root = ET.parse(path).getroot()
    except ET.ParseError:
        return None
    direct = [(a.text or '').strip() for a in root.findall(INKML + 'annotation')
              if a.get('type') == 'truth']
    if direct:
        text = max(direct, key=len)
    else:
        alls = [(a.text or '').strip() for a in root.iter(INKML + 'annotation')
                if a.get('type') == 'truth']
        if not alls:
            return None
        text = max(alls, key=len)
    text = text.strip()
    if text.startswith('$') and text.endswith('$'):
        text = text[1:-1].strip()
    return text or None


def stroke_boxes(strokes):
    out = []
    for s in strokes:
        xs = [p[0] for p in s]
        ys = [p[1] for p in s]
        out.append((min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)))
    return out


def union_box(boxes):
    x0 = min(b[0] for b in boxes)
    y0 = min(b[1] for b in boxes)
    x1 = max(b[0] + b[2] for b in boxes)
    y1 = max(b[1] + b[3] for b in boxes)
    return (x0, y0, x1 - x0, y1 - y0)


def one_row(strokes):
    """这些笔画是不是一行。

    与 `packages/recognizer/src/segment.ts` 的 `groupStrokesByRows` 同一把尺子：
    垂直间隙不超过 0.35 倍字高算同一行。
    跨行的文件不能当一行来量 —— 真值是整式的，识别结果却是几行。
    """
    boxes = stroke_boxes(strokes)
    heights = sorted(b[3] for b in boxes if b[3] > 0)
    if not heights:
        return False
    median = heights[len(heights) // 2]
    if median <= 0:
        return False
    tolerance = median * 0.35

    parent = list(range(len(boxes)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for i in range(len(boxes)):
        for j in range(i + 1, len(boxes)):
            a, b = boxes[i], boxes[j]
            gap = max(0.0, max(a[1], b[1]) - min(a[1] + a[3], b[1] + b[3]))
            if gap <= tolerance:
                union(i, j)

    roots = {find(i) for i in range(len(boxes))}
    return len(roots) == 1


def structure_signature(latex):
    """LaTeX 里的结构计数：与结构树的 stack/enclose/script 对照用。"""
    return {
        'frac': latex.count('\\frac') + latex.count('\\dfrac') + latex.count('\\tfrac'),
        'sqrt': latex.count('\\sqrt'),
        'pow': latex.count('^'),
        'sub': len(re.findall(r'_[a-zA-Z0-9]', latex)),
    }


def is_arith(latex):
    """只由数字与四则运算组成。

    与 `models/export_eval_data.py` 的同名判据一致 ——
    旧基准（horiz_train）量的是这一类，新基准要能跟它对上，
    否则两个数字不可比。
    """
    if not latex:
        return False
    t = latex.replace('\\times', 'x').replace('\\div', '/').replace('\\cdot', 'x')
    t = re.sub(r'\\frac\{[^{}]*\}\{[^{}]*\}', '', t)
    return bool(re.fullmatch(r'[0-9+\-x/=().\s]*', t)) and bool(re.search(r'[0-9]', t))


def is_horizontal(latex):
    """没有上下标、分式、根号这类纵向结构。

    旧基准的过滤条件是 `horizontal(latex) and is_arith(latex)`，
    两个判据都要，才能跟旧的 72.7% 对上。
    """
    if not latex:
        return False
    return not re.search(r'[_^]|\\frac|\\sqrt|\\sum|\\int|\\prod|\\lim|\\infty', latex)


def tags_of(latex, symbol_count):
    tags = []
    if '\\frac' in latex or '\\dfrac' in latex or '\\tfrac' in latex:
        tags.append('frac')
    if '\\sqrt' in latex:
        tags.append('sqrt')
    if '^' in latex or re.search(r'_[a-zA-Z0-9]', latex):
        tags.append('script')
    if not tags:
        tags.append('plain')
    if symbol_count >= LONG_SYMBOLS:
        tags.append('long')
    if is_horizontal(latex) and is_arith(latex):
        tags.append('arith')
    return tags


def sample_of(path, split):
    """一个 InkML 文件 -> 一条基准记录。解析不出来就返回 None 与原因。"""
    latex = root_truth(path)
    if not latex:
        return None, 'no-truth'
    try:
        strokes, groups = parse_inkml(path)
    except Exception:
        return None, 'parse-error'
    if not strokes or not groups:
        return None, 'no-groups'

    # 分组按笔画下标拼成连续的笔画表，每个符号记下自己占的那一段
    flat, spans, labels = [], [], []
    for lb, refs in groups:
        start = len(flat)
        for i in refs:
            if 0 <= i < len(strokes):
                flat.append(strokes[i])
        if len(flat) == start:
            continue
        spans.append([start, len(flat)])
        labels.append(lb)
    if not spans:
        return None, 'no-spans'

    # 分组顺序不等于阅读顺序：按横坐标重排，同 x 的按上下排
    order = sorted(
        range(len(spans)),
        key=lambda i: (
            round(min(p[0] for s in flat[spans[i][0]:spans[i][1]] for p in s), 1),
            round(min(p[1] for s in flat[spans[i][0]:spans[i][1]] for p in s), 1),
        ),
    )
    spans = [spans[i] for i in order]
    labels = [labels[i] for i in order]

    if not one_row(flat):
        return None, 'multi-row'

    # 坐标系：语料多半已经是纸面坐标（y 向下），与应用里的笔迹一致。
    # 判不出来的按原样；判得出是规格方向（y 向上）就取反。
    orientation = orientation_of(strokes, groups, latex)
    flat = to_screen(flat, orientation)
    boxes = stroke_boxes(flat)
    symbols = []
    for lb, (a, b) in zip(labels, spans):
        box = union_box(boxes[a:b])
        symbols.append({
            'label': lb,
            'span': [a, b],
            'box': [round(v, 2) for v in box],
        })

    return {
        'id': os.path.splitext(os.path.basename(path))[0],
        'source': os.path.relpath(path).replace('\\', '/'),
        'split': split,
        'orientation': orientation or 'unknown',
        'latex': latex,
        'tags': tags_of(latex, len(symbols)),
        'sig': structure_signature(latex),
        'symbols': symbols,
        'strokes': [[{'x': round(p[0], 2), 'y': round(p[1], 2)} for p in s] for s in flat],
    }, 'ok'


# ---------------------------------------------------------------- 主流程


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default=None,
                    help='语料根目录（默认自己往下找，不用手填）')
    ap.add_argument('--out', default=OUT_DIR)
    ap.add_argument('--limit', type=int, default=0, help='每个划分最多取多少条（0 = 全量）')
    ap.add_argument('--no-images', action='store_true')
    args = ap.parse_args()

    root = args.root or inkml_tree_root()
    if not os.path.isdir(root):
        print(f'语料目录不存在：{root}')
        return 1

    files = discover(root)
    print(f'语料文件 {len(files)} 个（根目录 {root}）', flush=True)

    os.makedirs(args.out, exist_ok=True)
    records = {'dev': [], 'test': []}
    reasons = {}
    for i, (path, split) in enumerate(files):
        rec, reason = sample_of(path, split)
        if rec is None:
            reasons[reason] = reasons.get(reason, 0) + 1
            continue
        records[split].append(rec)
        if (i + 1) % 2000 == 0:
            print(f'  解析 {i + 1}/{len(files)}', flush=True)

    print(f'可用样本 dev {len(records["dev"])}，test {len(records["test"])}')
    print('跳过的：' + '  '.join(f'{k}={v}' for k, v in sorted(reasons.items(), key=lambda kv: -kv[1])))

    # 图与标注同一遍：图用存进记录的那份笔画渲染
    vlm = {'dev': [], 'test': []}
    for split, rows in records.items():
        img_dir = os.path.join(args.out, 'images', split)
        if not args.no_images:
            os.makedirs(img_dir, exist_ok=True)
        for i, rec in enumerate(rows):
            if args.limit and i >= args.limit:
                break
            rel_img = ''
            if not args.no_images:
                strokes = [[(p['x'], p['y']) for p in s] for s in rec['strokes']]
                # 不翻：图是正的，人看得懂，第三方模型也认得。
                # 现在的多模态权重只认倒的（训练图是倒的），它走自己的渲染器。
                img = render(strokes, height=IMAGE_HEIGHT, flip=False)
                if img is None:
                    continue
                name = f'{i:05d}.png'
                img.save(os.path.join(img_dir, name))
                rel_img = f'images/{split}/{name}'
            vlm[split].append({'image': rel_img, 'latex': rec['latex'],
                               'id': rec['id'], 'tags': rec['tags']})
            rec['image'] = rel_img

    for split, rows in records.items():
        with open(os.path.join(args.out, f'{split}.json'), 'w', encoding='utf-8') as fh:
            json.dump(rows, fh, ensure_ascii=False)
        with open(os.path.join(args.out, f'{split}.vlm.jsonl'), 'w', encoding='utf-8') as fh:
            for row in vlm[split]:
                fh.write(json.dumps(row, ensure_ascii=False) + '\n')

    # 分层统计：一眼看得出每层有多少条
    for split in ('dev', 'test'):
        counts = {}
        for rec in records[split]:
            for t in rec['tags']:
                counts[t] = counts.get(t, 0) + 1
        print(f'{split}: ' + '  '.join(f'{k}={v}' for k, v in sorted(counts.items())))

    print(f'写到 {args.out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())

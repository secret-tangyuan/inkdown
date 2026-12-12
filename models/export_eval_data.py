# -*- coding: utf-8 -*-
"""导出评测数据。

产出两套数据：
  - horiz_train.json / horiz_test.json：横排四则运算，带真值分组边界，
    用来评估切分与识别的端到端效果；
  - audit-arith.json：算术留出集，给浏览器审计页用。

"横排"的判据是 latex 里没有上下标、分式、根号这类纵向结构。
只看符号标签是不够的——分式的分数线也标成 '-'，
会把分式误判成减号，评测口径会整个偏掉。
"""
import os, sys, glob, json, re, random
sys.path.insert(0, 'tools')
from inkml_parse import parse_inkml
from symbol_corpus import inkml_root, inkml_files
import xml.etree.ElementTree as ET

INKML = '{http://www.w3.org/2003/InkML}'

OUT_DIR = 'data/audit'
PUBLIC_DIR = 'apps/web/public/data'


def truth_latex(path):
    root = ET.parse(path).getroot()
    for ann in root.iter(INKML + 'annotation'):
        if ann.get('type') == 'truth':
            t = (ann.text or '').strip()
            return t[1:-1] if t.startswith('$') else t
    return None


def horizontal(latex):
    """没有上下标、分式、根号这类纵向结构。"""
    return bool(latex) and not re.search(r'[_^]|\\frac|\\sqrt|\\sum|\\int|\\prod|\\lim|\\infty', latex)


def is_arith(latex):
    """只由数字与四则运算组成。"""
    if not latex:
        return False
    t = latex.replace('\\times', 'x').replace('\\div', '/').replace('\\cdot', 'x')
    t = re.sub(r'\\frac\{[^{}]*\}\{[^{}]*\}', '', t)
    return bool(re.fullmatch(r'[0-9+\-x/=().\s]*', t)) and bool(re.search(r'[0-9]', t))


def to_rows(path):
    """inkml -> 带真值分组边界的笔画数据。"""
    latex = truth_latex(path)
    strokes, groups = parse_inkml(path)
    if not strokes or not groups:
        return None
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
        return None

    # 分组按横坐标排序才是阅读顺序。
    # inkml 里的 traceGroup 排列顺序不等于书写顺序，
    # 直接拿它当真值会把长表达式整条判错。
    order = sorted(range(len(spans)), key=lambda i: min(
        p[0] for s in flat[spans[i][0]:spans[i][1]] for p in s))
    return {
        'latex': latex,
        'groups': [labels[i] for i in order],
        'spans': [spans[i] for i in order],
        'strokes': [[{'x': p[0], 'y': p[1]} for p in s] for s in flat],
    }


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(PUBLIC_DIR, exist_ok=True)

    root = inkml_root()
    test_files = inkml_files(root, 'test')
    train_files = inkml_files(root, 'train')
    if not test_files and not train_files:
        print(f'{root} 里没有找到 InkML 语料，导出来的是空的。', flush=True)
        print('把语料放到 data/raw/ 下（目录里有 train / test 子目录），'
              '或者用环境变量 INKDOWN_INKML_ROOT 指到别处。', flush=True)
        return 1

    for name, files in [('horiz_test', test_files), ('horiz_train', train_files)]:
        rows = []
        for f in files:
            latex = truth_latex(f)
            if not (horizontal(latex) and is_arith(latex)):
                continue
            row = to_rows(f)
            if row:
                row['split'] = 'test' if name.endswith('test') else 'train'
                rows.append(row)
        with open(f'{OUT_DIR}/{name}.json', 'w', encoding='utf-8') as fh:
            json.dump(rows, fh, ensure_ascii=False)
        with open(f'{PUBLIC_DIR}/{name}.json', 'w', encoding='utf-8') as fh:
            json.dump(rows, fh, ensure_ascii=False)
        print(f'{name}: {len(rows)} 条，符号 {sum(len(r["groups"]) for r in rows)} 个')

    # 算术留出集：从训练划分里随机抽一批，训练时不用它们
    random.seed(7)
    pool = []
    for f in train_files:
        latex = truth_latex(f)
        if not (horizontal(latex) and is_arith(latex)):
            continue
        row = to_rows(f)
        if row:
            row['split'] = 'arith'
            pool.append(row)
    random.shuffle(pool)
    holdout = pool[:80]
    with open(f'{PUBLIC_DIR}/audit-arith.json', 'w', encoding='utf-8') as fh:
        json.dump(holdout, fh, ensure_ascii=False)
    print(f'audit-arith: {len(holdout)} 条')


if __name__ == '__main__':
    sys.exit(main())

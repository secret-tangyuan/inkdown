"""把旧的评测集（`models/export_eval_data.py` 导出的那份）转成基准格式。

用途是**对口径**：旧基准量出的是 72.7%（set-2011 train，484 条横排四则），
新基准换了语料与统计口径，数字不能直接比。这份转换让旧集走新链路，
同一条式子、同一套判据，两边的数字才是同一把尺子。

    python tools/bench_from_old.py
    MSYS_NO_PATHCONV=1 node tools/bench.mjs data/bench/old_horiz_train.json shots/old_horiz.json
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from build_benchmark import structure_signature, tags_of  # noqa: E402

OLD_DIR = 'apps/web/public/data'
OUT_DIR = 'data/bench'


def convert(name):
    path = os.path.join(OLD_DIR, f'{name}.json')
    if not os.path.isfile(path):
        print(f'找不到 {path}，先跑 models/export_eval_data.py')
        return []
    rows = json.load(open(path, encoding='utf-8'))
    out = []
    for i, r in enumerate(rows):
        strokes = r['strokes']
        symbols = []
        for label, (a, b) in zip(r['groups'], r['spans']):
            xs = [p['x'] for s in strokes[a:b] for p in s]
            ys = [p['y'] for s in strokes[a:b] for p in s]
            if not xs:
                continue
            symbols.append({
                'label': label,
                'span': [a, b],
                'box': [round(min(xs), 2), round(min(ys), 2),
                        round(max(xs) - min(xs), 2), round(max(ys) - min(ys), 2)],
            })
        out.append({
            'id': f'{name}-{i}',
            'source': 'old',
            'split': r.get('split', ''),
            'orientation': 'down',
            'latex': r['latex'],
            'tags': tags_of(r['latex'], len(symbols)),
            'sig': structure_signature(r['latex']),
            'symbols': symbols,
            'strokes': [[{'x': round(p['x'], 2), 'y': round(p['y'], 2)} for p in s]
                        for s in strokes],
        })
    return out


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for name in ('horiz_train', 'horiz_test', 'audit-arith'):
        rows = convert(name)
        if not rows:
            continue
        out = os.path.join(OUT_DIR, f'old_{name}.json')
        with open(out, 'w', encoding='utf-8') as fh:
            json.dump(rows, fh, ensure_ascii=False)
        arith = sum(1 for r in rows if 'arith' in r['tags'])
        print(f'{out}：{len(rows)} 条（arith 标签 {arith} 条）')


if __name__ == '__main__':
    main()

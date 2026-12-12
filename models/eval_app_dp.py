# -*- coding: utf-8 -*-
"""用 DP 分割评估 CNN 路径：切点由分类器置信度决定。"""
import os, sys, glob, json, re, time
import numpy as np
import onnxruntime as ort
sys.path.insert(0, 'tools')
sys.path.insert(0, 'models')
from inkml_parse import parse_inkml
from symbol_corpus import inkml_root, inkml_files
from dp_segment import make_line_map, clip_stroke, render_normalized, candidate_cuts, score_segment, segment_line


def norm(s):
    s = s.strip().replace('$', '').replace(' ', '')
    s = s.replace('\\times', 'x').replace('\\div', '/').replace('\\cdot', 'x')
    s = re.sub(r'\\frac\{([^{}]*)\}\{([^{}]*)\}', r'(\1)/(\2)', s)
    return s


def main():
    sess = ort.InferenceSession('models/out/symbols.onnx', providers=['CPUExecutionProvider'])
    labels = json.load(open('models/out/symbols.vocab.json', encoding='utf-8'))['labels']
    root = inkml_root()
    holdout = [json.loads(l) for l in open('data/expr/arith-holdout.vlm.jsonl', encoding='utf-8')]
    by_name = {os.path.splitext(os.path.basename(r['image']))[0]: r for r in holdout}

    ok = n = 0
    shown = 0
    t0 = time.time()
    for f in inkml_files(root, 'train'):
        key = os.path.splitext(os.path.basename(f))[0].replace(' ', '_')
        if key not in by_name:
            continue
        want = by_name[key]['latex']
        strokes, groups = parse_inkml(f)
        if not strokes:
            continue
        used = [strokes[r] for lb, refs in groups for r in refs if 0 <= r < len(strokes)]
        if not used:
            continue
        n += 1
        line = make_line_map(used)
        pred, confs = segment_line(line, sess, labels)
        if norm(' '.join(pred)) == norm(want):
            ok += 1
        elif shown < 10:
            shown += 1
            print(f'  真: {want}\n  猜: {" ".join(pred)}')
    print(f'DP 分割端到端整式正确: {ok}/{n} = {ok/max(n,1):.3f}  平均每条 {(time.time()-t0)/max(n,1):.2f}s')


if __name__ == '__main__':
    main()

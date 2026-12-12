# -*- coding: utf-8 -*-
"""导出图像 + LaTeX 真值对，供多模态模型微调。"""
import os, sys, glob, json, re
import xml.etree.ElementTree as ET

sys.path.insert(0, 'tools')
from symbol_corpus import inkml_root, inkml_files

INKML = '{http://www.w3.org/2003/InkML}'


def truth_latex(path):
    root = ET.parse(path).getroot()
    for ann in root.iter(INKML + 'annotation'):
        if ann.get('type') == 'truth':
            t = (ann.text or '').strip()
            if t.startswith('$') and t.endswith('$'):
                return t[1:-1].strip()
            return t
    return None


def clean(t):
    t = t.strip()
    t = re.sub(r'\s+', ' ', t)
    return t


def main():
    root = inkml_root()
    splits = {
        'train': inkml_files(root, 'train'),
        'test': inkml_files(root, 'test'),
    }
    for split, files in splits.items():
        img_dir = f'data/expr/{split}'
        out = []
        missing = 0
        for f in files:
            name = os.path.splitext(os.path.basename(f))[0].replace(' ', '_') + '.png'
            path = os.path.join(img_dir, name)
            if not os.path.exists(path):
                missing += 1
                continue
            lt = truth_latex(f)
            if not lt or len(lt) > 120:
                continue
            out.append({'image': path, 'latex': clean(lt)})
        with open(f'data/expr/{split}.vlm.jsonl', 'w', encoding='utf-8') as fh:
            for r in out:
                fh.write(json.dumps(r, ensure_ascii=False) + '\n')
        print(f'{split}: {len(out)} 条（缺图 {missing}）')
        # 抽样看看
        for r in out[:6]:
            print('   ', r['latex'])


if __name__ == '__main__':
    main()

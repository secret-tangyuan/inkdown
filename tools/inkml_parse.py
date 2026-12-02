# -*- coding: utf-8 -*-
"""inkml 解析：从笔画里取出真实坐标。

坑：部分文件的 traceFormat 声明了第三个通道（时间戳或压力），
但实际数据是同一组 (X, Y) 点被平移复制了三遍。
一律按声明的通道切分会把第三份当成坐标，包围盒被撑到百倍，
渲染出来是一块实心色斑，模型自然读不出。

做法：先按 (X, Y) 成对切分，再按"整体是否明显更紧凑"判定重复周期，
只保留第一遍。
"""
import re
import xml.etree.ElementTree as ET

INKML = '{http://www.w3.org/2003/InkML}'


def _bbox(pts):
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def _area(b):
    return max(b[2] - b[0], 1e-6) * max(b[3] - b[1], 1e-6)


def detect_repeat_period(pairs, max_period=8):
    """找出使包围盒明显收紧的重复周期，没有则返回 None。"""
    n = len(pairs)
    if n < 6:
        return None
    whole = _area(_bbox(pairs))
    best_p, best_ratio = None, 1.0
    for p in range(2, max_period + 1):
        if n // p < 2:
            break
        sub = pairs[0::p]
        ratio = _area(_bbox(sub)) / whole
        if ratio < best_ratio:
            best_p, best_ratio = p, ratio
    if best_p is not None and best_ratio < 0.35:
        return best_p
    return None


def _parse_trace(text):
    nums = [float(v) for v in re.split(r'[\s,]+', (text or '').strip()) if v not in ('', '-')]
    pairs = list(zip(nums[0::2], nums[1::2]))
    period = detect_repeat_period(pairs)
    if period:
        pairs = pairs[0::period]
    return pairs


def parse_inkml(path):
    """返回 (所有笔画, [(标签, 笔画下标列表), ...])，顺序为文档顺序。"""
    root = ET.parse(path).getroot()

    strokes = []
    for tr in root.iter(INKML + 'trace'):
        pts = _parse_trace(tr.text)
        if pts:
            strokes.append(pts)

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

# -*- coding: utf-8 -*-
"""inkml 解析：从笔画里取出真实坐标。

坑一：部分文件的 traceFormat 声明了第三个通道（时间戳或压力），
但实际数据是同一组 (X, Y) 点被平移复制了三遍。
一律按声明的通道切分会把第三份当成坐标，包围盒被撑到百倍，
渲染出来是一块实心色斑，模型自然读不出。

做法：先按 (X, Y) 成对切分，再按"整体是否明显更紧凑"判定重复周期，
只保留第一遍。

坑二：约九成的文件是 (X, Y, 时间戳) 三个通道，时间戳在两百万上下、
整条 trace 单调递增。按两通道成对读，第三个数会被当成 Y 坐标 ——
笔画被撑到几千像素宽，包围盒与阅读顺序一起乱掉。
这类文件按 `file_stride` 判出通道数后再切。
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


def _parse_trace(text, stride=2):
    nums = [float(v) for v in re.split(r'[\s,]+', (text or '').strip()) if v not in ('', '-')]
    if stride == 3:
        return list(zip(nums[0::3], nums[1::3]))
    pairs = list(zip(nums[0::2], nums[1::2]))
    period = detect_repeat_period(pairs)
    if period:
        pairs = pairs[0::period]
    return pairs


def _bbox_of(pairs):
    xs = [p[0] for p in pairs]
    ys = [p[1] for p in pairs]
    return min(xs), min(ys), max(xs), max(ys)


def _area(b):
    return max(b[2] - b[0], 1e-6) * max(b[3] - b[1], 1e-6)


def _third_is_timestamp(nums):
    """这一条 trace 的第三通道是不是时间戳。

    时间戳的两个特征：整条 trace 里单调不减；量级远大于坐标
    （两百万对几百，时间戳不会跟坐标一个量级）。
    """
    if len(nums) < 6 or len(nums) % 3 != 0:
        return False
    third = nums[2::3]
    xy = [v for i in range(len(nums) // 3) for v in (nums[3 * i], nums[3 * i + 1])]
    if not third or not xy:
        return False
    if not all(third[i] <= third[i + 1] + 1e-6 for i in range(len(third) - 1)):
        return False
    return min(abs(v) for v in third) > 20 * max(abs(v) for v in xy)


def parse_inkml(path):
    """返回 (所有笔画, [(标签, 笔画下标列表), ...])，顺序为文档顺序。"""
    root = ET.parse(path).getroot()

    traces = list(root.iter(INKML + 'trace'))
    seqs = []
    for tr in traces:
        nums = [float(v) for v in re.split(r'[\s,]+', (tr.text or '').strip()) if v not in ('', '-')]
        seqs.append(nums)

    # 按每条 trace 判通道数，再取文件里的多数意见。
    # 混着通道的文件里，少数那条可能自己看不出第三通道是时间戳 ——
    # 那就按多数意见读，但要用笔画的尺度再核一遍：
    # 尺度差出十倍说明这条其实是两通道。
    per_trace = [_third_is_timestamp(s) for s in seqs if s]
    file3 = bool(per_trace) and sum(per_trace) * 2 > len(per_trace)
    typical = None
    if file3:
        areas = sorted(
            _area(_bbox_of(list(zip(s[0::3], s[1::3]))))
            for s in seqs if s and _third_is_timestamp(s)
        )
        typical = areas[len(areas) // 2] if areas else None

    strokes = []
    for tr, nums in zip(traces, seqs):
        stride = 2
        if nums and _third_is_timestamp(nums):
            stride = 3
        elif file3 and len(nums) % 3 == 0 and len(nums) >= 6 and typical:
            if _area(_bbox_of(list(zip(nums[0::3], nums[1::3])))) <= 4 * typical:
                stride = 3
        pts = _parse_trace(tr.text, stride)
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

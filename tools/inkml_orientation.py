# -*- coding: utf-8 -*-
r"""InkML 语料的坐标系归一。

**为什么要有这一步。** InkML 规格里 y 向上，纸面坐标（画布）里 y 向下。
两套口径混着走，模型就会看到倒过来的字：

- 训练用的语料是 InkML（y 向上），渲染时翻转一次 → 图是正的；
- 应用里的笔迹是屏幕坐标（y 向下），渲染时若也翻转 → 图是倒的。

而模型只认训练时见过的方向。所以**渲染不翻转，语料在读进来时就翻成屏幕坐标** ——
两边从此逐像素一致（`packages/recognizer/src/vlm/backend.ts` 的 `rowRaster` 不再翻转）。

**语料的坐标系并不统一。** 实测（2026-12，渲染出来看）：

- `set-x`：y 向上（规格）→ 读进来时把 y 取反；
- `set-2012`：y 向下（已经是纸面坐标）→ 原样保留。

判定不靠目录名，靠内容：拿 LaTeX 真值里的第一个 `\frac{A}{B}`，
把 A、B 拆成记号，与横杠上下两堆笔画**按标签多重集**比对 ——
哪一边更像 A，哪一边就是分子。这一步定的是"哪边在上"，
再与原始 y 的方向一比，就知道这份文件是 y 向上还是 y 向下。

判不出来的文件（没有分式、标签对不上）按所在目录的默认约定走。
"""
import re
import sys

sys.path.insert(0, 'tools')
from inkml_parse import parse_inkml  # noqa: E402,F401

# 命令（\pi 之类）算一个记号，其余按单个字符算
_CMD = re.compile(r'\\[a-zA-Z]+')


def latex_atoms(text):
    r"""LaTeX 片段 -> 记号列表（与 InkML 分组标签同一套写法）。

    `\pi` 记成 '\\pi'，字母数字各自一个记号，运算符与括号各一个。
    """
    if not text:
        return []
    out = []
    for m in _CMD.finditer(text):
        out.append(m.group(0))
        text = text[:m.start()] + ' ' + text[m.end():]
    for ch in text:
        if ch.isspace() or ch in '{}':
            continue
        out.append(ch)
    return out


def frac_parts(latex):
    """第一个 \frac{A}{B} 的 A 与 B（原文）。"""
    i = latex.find('\\frac')
    if i < 0:
        return None
    j = i + 5
    depth = 0
    parts = []
    cur = ''
    while j < len(latex):
        c = latex[j]
        if c == '{':
            depth += 1
            if depth == 1:
                j += 1
                continue
        elif c == '}':
            depth -= 1
            if depth == 0:
                parts.append(cur)
                cur = ''
                j += 1
                if len(parts) == 2:
                    return parts
                continue
        if depth >= 1:
            cur += c
        j += 1
    return None


def _groups(groups):
    """分组 -> [(标签, y 下沿, y 上沿, x 左, x 右)]"""
    items = []
    for lb, refs in groups:
        if not lb:
            continue
        items.append((lb, refs))
    return items


def orientation_of(strokes, groups, latex):
    """这份文件的 y 是向上还是向下。

    返回 'up'（规格：y 越大越靠上）、'down'（纸面：y 越大越靠下）或 None（判不出）。

    判据：找出横杠（最宽的那条横笔），把它上下的两组笔画分别与
    LaTeX 里分子 A、分母 B 的记号多重集比对 ——
    上面那堆更像 A，就是"上面"，再与原始 y 的方向一比即知坐标系。
    """
    parts = frac_parts(latex or '')
    if not parts:
        return None
    want_num = latex_atoms(parts[0])
    want_den = latex_atoms(parts[1])
    if not want_num or not want_den:
        return None

    boxes = []
    for lb, refs in groups:
        valid = [i for i in refs if 0 <= i < len(strokes)]
        if not valid:
            continue
        ys = [p[1] for i in valid for p in strokes[i]]
        xs = [p[0] for i in valid for p in strokes[i]]
        boxes.append({'label': lb, 'y0': min(ys), 'y1': max(ys),
                      'x0': min(xs), 'x1': max(xs)})
    if len(boxes) < 3:
        return None

    # 横杠：宽而扁的那一条
    bar = None
    for b in boxes:
        w = b['x1'] - b['x0']
        h = b['y1'] - b['y0']
        if w <= 0:
            continue
        if h > w * 0.5:
            continue
        if bar is None or w > (bar['x1'] - bar['x0']):
            bar = b
    if bar is None:
        return None

    bcy = (bar['y0'] + bar['y1']) / 2
    inside = [b for b in boxes if b is not bar and b['x0'] < bar['x1'] and b['x1'] > bar['x0']]
    above = [b for b in inside if (b['y0'] + b['y1']) / 2 > bcy]
    below = [b for b in inside if (b['y0'] + b['y1']) / 2 < bcy]
    if not above or not below:
        return None

    def match(bucket, want):
        """这一堆与想要的记号多重集差多少（差得越少越像）。"""
        have = [b['label'] for b in bucket]
        pool = list(have)
        missing = 0
        for label in want:
            if label in pool:
                pool.remove(label)
            else:
                missing += 1
        return missing + len(pool)

    up_score = match(above, want_num) + match(below, want_den)
    down_score = match(below, want_num) + match(above, want_den)
    if up_score < down_score:
        # 分子在原始 y 更大的一侧 -> 规格（y 向上）
        return 'up'
    if down_score < up_score:
        return 'down'
    return None


def to_screen(strokes, orientation):
    """把笔画转成屏幕坐标（y 向下）。

    orientation 为 'up' 时把 y 取反；'down' 与 None 原样保留。
    """
    if orientation != 'up':
        return [list(s) for s in strokes]
    return [[(p[0], -p[1]) for p in s] for s in strokes]

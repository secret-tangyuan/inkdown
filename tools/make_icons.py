# -*- coding: utf-8 -*-
import os, io, math
from PIL import Image, ImageDraw, ImageFont

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.join(root, "apps", "web", "public", "icons")
os.makedirs(out, exist_ok=True)

PAPER = (250, 247, 240)
INK = (23, 32, 46)
BLUE = (47, 99, 216)

def rounded(size, radius_ratio=0.22):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=PAPER + (255,))
    return img, d

def find_font(names, size):
    for n in names:
        p = os.path.join(r"C:\Windows\Fonts", n)
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()

def draw_mark(img, d, size):
    """手写感的算式：一条下划笔迹 + 等号。"""
    s = size / 512
    ink_font = find_font(['segoeui.ttf', 'arial.ttf'], int(150 * s))
    eq_font = find_font(['georgia.ttf', 'times.ttf'], int(150 * s))
    d.text((int(72 * s), int(96 * s)), '12', font=ink_font, fill=INK + (255,))
    d.text((int(214 * s), int(96 * s)), '+', font=eq_font, fill=BLUE + (255,))
    d.text((int(296 * s), int(96 * s)), '3', font=ink_font, fill=INK + (255,))
    # 手写下划线
    pts = [(int((70 + t * 370) * s), int((300 + math.sin(t * 3.4) * 7) * s)) for t in [i / 40 for i in range(41)]]
    d.line(pts, fill=BLUE + (255,), width=max(2, int(9 * s)), joint='curve')

for size in (192, 512):
    img, d = rounded(size)
    draw_mark(img, d, size)
    img.save(os.path.join(out, f'icon-{size}.png'))

# maskable：内容留出安全边距
for size in (192, 512):
    img, d = rounded(size, 0.5)
    draw_mark(img, d, int(size * 0.78))
    base = Image.new('RGBA', (size, size), PAPER + (255,))
    base.alpha_composite(img, (int(size * 0.11), int(size * 0.11)))
    base.save(os.path.join(out, f'maskable-{size}.png'))

print('图标已生成:', os.listdir(out))

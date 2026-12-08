# -*- coding: utf-8 -*-
"""生成安装器用的界面图（WiX 的横幅与对话框图、NSIS 的页头图）。

安装器默认是灰底黑字，看着像十年前的软件。这里按应用的配色做几张图：
米白纸底、靛蓝的标记与字，跟应用本身一套样子。

用的是应用自己的图标（apps/web/public/icons/icon-512.png），不另画一套。

WiX 要 BMP（横幅 493x58、对话框 493x312），NSIS 的页头 150x57。

用法：python tools/make_installer_images.py
"""

import os

from PIL import Image, ImageDraw, ImageFont

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
wix_dir = os.path.join(root, "apps", "desktop", "src-tauri", "wix")
nsis_dir = os.path.join(root, "apps", "desktop", "src-tauri", "nsis")
icon_path = os.path.join(root, "apps", "web", "public", "icons", "icon-512.png")
os.makedirs(wix_dir, exist_ok=True)
os.makedirs(nsis_dir, exist_ok=True)

PAPER = (250, 247, 240)
INK = (23, 32, 46)
INK_2 = (85, 97, 111)
BLUE = (42, 78, 196)

NAME = "墨落笔"
TAGLINE = "手写算式识别计算器"


def find_font(names, size):
    """在 Windows 字体目录里找一个能用的字体。"""
    for n in names:
        p = os.path.join(r"C:\Windows\Fonts", n)
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def mark(size):
    """应用自己的图标，缩到要的大小。"""
    img = Image.open(icon_path).convert("RGB")
    return img.resize((size, size), Image.LANCZOS)


def paper(w, h):
    """纸底。

    纯平色：图标自己的底色也是这个平色，铺渐变会在图标四周露出一圈方块。
    """
    return Image.new("RGB", (w, h), PAPER)


def text(d, xy, s, font, fill, anchor="la"):
    d.text(xy, s, font=font, fill=fill, anchor=anchor)


def paste_mark(img, m, xy):
    """贴图标：图标底色就是纸底，贴上去看不出接缝。"""
    base = img.convert("RGBA")
    base.alpha_composite(m.convert("RGBA"), xy)
    return base.convert("RGB")


def banner():
    """WiX 横幅：493x58。图标 + 名字 + 一行小字。"""
    w, h = 493, 58
    img = paper(w, h)
    img = paste_mark(img, mark(40), (14, 9))
    d = ImageDraw.Draw(img)
    text(d, (68, 9), NAME, find_font(["msyhbd.ttc", "msyh.ttc", "simhei.ttf"], 19), INK)
    text(d, (69, 32), TAGLINE, find_font(["msyh.ttc", "simhei.ttf"], 10), INK_2)
    img.save(os.path.join(wix_dir, "banner.bmp"))


def dialog():
    """WiX 对话框图：493x312。图标 + 名字 + 一行小字。"""
    w, h = 493, 312
    img = paper(w, h)
    img = paste_mark(img, mark(132), (int((w - 132) / 2), 40))
    d = ImageDraw.Draw(img)
    text(d, (w // 2, 196), NAME, find_font(["msyhbd.ttc", "msyh.ttc", "simhei.ttf"], 30), INK, anchor="ma")
    d.line([(int(w / 2) - 40, 242), (int(w / 2) + 40, 242)], fill=BLUE, width=2)
    text(d, (w // 2, 256), TAGLINE, find_font(["msyh.ttc", "simhei.ttf"], 13), INK_2, anchor="ma")
    img.save(os.path.join(wix_dir, "dialog.bmp"))


def nsis_header():
    """NSIS 页头图：150x57。"""
    w, h = 150, 57
    img = paper(w, h)
    img = paste_mark(img, mark(38), (8, 10))
    d = ImageDraw.Draw(img)
    text(d, (54, 12), NAME, find_font(["msyhbd.ttc", "msyh.ttc", "simhei.ttf"], 16), INK)
    text(d, (55, 33), TAGLINE, find_font(["msyh.ttc", "simhei.ttf"], 8), INK_2)
    img.save(os.path.join(nsis_dir, "header.bmp"))


def nsis_sidebar():
    """NSIS 欢迎页与结束页的侧图：164x314。"""
    w, h = 164, 314
    img = paper(w, h)
    img = paste_mark(img, mark(118), (int((w - 118) / 2), 66))
    d = ImageDraw.Draw(img)
    text(d, (w // 2, 208), NAME, find_font(["msyhbd.ttc", "msyh.ttc", "simhei.ttf"], 22), INK, anchor="ma")
    d.line([(int(w / 2) - 28, 244), (int(w / 2) + 28, 244)], fill=BLUE, width=2)
    text(d, (w // 2, 256), TAGLINE, find_font(["msyh.ttc", "simhei.ttf"], 10), INK_2, anchor="ma")
    img.save(os.path.join(nsis_dir, "sidebar.bmp"))


if __name__ == "__main__":
    banner()
    dialog()
    nsis_header()
    nsis_sidebar()
    print("安装器界面图已生成：", os.listdir(wix_dir), os.listdir(nsis_dir))

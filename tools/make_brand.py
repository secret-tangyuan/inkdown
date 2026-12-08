# -*- coding: utf-8 -*-
"""由徽章底图生成各端图标与封面。

底图是黑色徽章 + 透明背景：
识别出黑色像素，换成主题色，保留原有的抗锯齿边缘。
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "raw", "brand", "badge-src.png")

THEME = (42, 78, 196)        # 靛蓝 #2A4EC4
PAPER = (250, 247, 240)      # 米白 #FAF7F0
INK = (23, 32, 46)           # 墨 #17202E

web_icons = os.path.join(ROOT, "apps", "web", "public", "icons")
tauri_icons = os.path.join(ROOT, "apps", "desktop", "src-tauri", "icons")
android_res = os.path.join(ROOT, "apps", "mobile", "android", "app", "src", "main", "res")
docs = os.path.join(ROOT, "docs")


def recolored() -> Image.Image:
    """黑像素换成主题色，透明度按亮度还原。"""
    src = Image.open(SRC).convert("RGBA")
    r, g, b, a = src.split()
    # 底图是黑字透明底：亮度越低越实，用它还原边缘的柔和度
    alpha = a.point(lambda v: v)
    solid = Image.new("RGBA", src.size, THEME + (0,))
    solid.putalpha(alpha)
    return solid


def on_paper(mark: Image.Image, size: int, inset: float = 0.0, radius_ratio: float = 0.0) -> Image.Image:
    """把徽章放到米白底上，可留白边、可切圆角。"""
    base = Image.new("RGBA", (size, size), PAPER + (255,))
    if radius_ratio > 0:
        mask = Image.new("L", (size, size), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=255)
        base.putalpha(mask)
    inner = int(size * (1 - inset * 2))
    resized = mark.resize((inner, inner), Image.LANCZOS)
    base.alpha_composite(resized, (int((size - inner) / 2), int((size - inner) / 2)))
    return base


def main():
    mark = recolored()

    for size in (192, 512):
        on_paper(mark, size, inset=0.08, radius_ratio=0.22).convert("RGB").save(
            os.path.join(web_icons, f"icon-{size}.png"))
        on_paper(mark, size, inset=0.16, radius_ratio=0.5).convert("RGB").save(
            os.path.join(web_icons, f"maskable-{size}.png"))

    base = on_paper(mark, 512, inset=0.08, radius_ratio=0.22)
    for size in (32, 128, 256, 512):
        base.resize((size, size), Image.LANCZOS).save(os.path.join(tauri_icons, f"{size}x{size}.png"))
    base.save(os.path.join(tauri_icons, "icon.png"))
    base.save(os.path.join(tauri_icons, "icon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    base.save(os.path.join(tauri_icons, "icon.icns"), sizes=[(16, 16), (32, 32), (128, 128), (256, 256), (512, 512)])

    # Android：前景是徽章，背景是米白；各密度一套
    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    fg_scale = 108 / 48  # 自适应图标前景按 108dp 画
    for folder, size in densities.items():
        target = os.path.join(android_res, f"mipmap-{folder}")
        os.makedirs(target, exist_ok=True)
        on_paper(mark, size, inset=0.1, radius_ratio=0.0).convert("RGB").save(
            os.path.join(target, "ic_launcher.png"))
        on_paper(mark, size, inset=0.1, radius_ratio=0.5).convert("RGB").save(
            os.path.join(target, "ic_launcher_round.png"))
        fg = int(size * fg_scale)
        fg_mark = mark.resize((int(fg * 0.62), int(fg * 0.62)), Image.LANCZOS)
        canvas = Image.new("RGBA", (fg, fg), (0, 0, 0, 0))
        canvas.alpha_composite(fg_mark, ((fg - fg_mark.width) // 2, (fg - fg_mark.height) // 2))
        canvas.save(os.path.join(target, "ic_launcher_foreground.png"))

    with open(os.path.join(android_res, "values", "ic_launcher_background.xml"), "w", encoding="utf-8") as fh:
        fh.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FAF7F0</color>\n</resources>\n')

    # 封面：徽章 + 名字
    cover = Image.new("RGB", (1920, 1080), PAPER)
    draw = ImageDraw.Draw(cover)
    badge = mark.resize((620, 620), Image.LANCZOS)
    cover.paste(badge, (200, 230), badge)
    font_path = r"C:\Windows\Fonts\msyhbd.ttc"
    if not os.path.exists(font_path):
        font_path = r"C:\Windows\Fonts\msyh.ttc"
    title_font = ImageFont.truetype(font_path, 150)
    sub_font = ImageFont.truetype(font_path, 46)
    draw.text((900, 380), "墨落笔", font=title_font, fill=INK)
    draw.text((906, 566), "落笔记式，下笔就行", font=sub_font, fill=THEME)
    cover.save(os.path.join(docs, "cover.png"))
    print("图标与封面已生成")


if __name__ == "__main__":
    main()

# -*- coding: utf-8 -*-
"""生成 Tauri 需要的图标集。"""
import os
from PIL import Image

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(root, "apps", "web", "public", "icons", "icon-512.png")
dst = os.path.join(root, "apps", "desktop", "src-tauri", "icons")
os.makedirs(dst, exist_ok=True)
base = Image.open(src).convert("RGBA")
for size in (32, 128, 256, 512):
    base.resize((size, size), Image.LANCZOS).save(os.path.join(dst, f"{size}x{size}.png"))
base.save(os.path.join(dst, "icon.png"))
base.save(os.path.join(dst, "icon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("Tauri 图标已生成:", os.listdir(dst))

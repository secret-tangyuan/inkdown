#!/usr/bin/env python3
"""写更新清单 latest.json。

客户端（桌面端与安卓端）查更新时只取一份几百字节的 JSON，
放在"资源地址"那个基址下。这里按一次发布的样子写出来：

    {
      "version": "0.1.0-beta.2",
      "notes": "这次改了什么",
      "publishedAt": "2026-12-08",
      "downloads": [
        { "label": "Windows 小包", "url": "https://…/InkDown-small-setup.exe",
          "size": 5898070, "sha256": "…" }
      ]
    }

基址可以换成任何服务器，所以"发布页在哪"不用写死在代码里。

sha256 是给客户端核对用的：桌面的"装上"会先核对哈希，对不上就不装 ——
下载坏了的安装包会把应用弄成半残。

用法：

    python tools/write_update_manifest.py \
        --version 0.1.0-beta.2 \
        --notes "这次改了什么" \
        --repo https://github.com/owner/repo \
        --tag v0.1.0-beta.2 \
        --dist dist \
        --out latest.json
"""

import argparse
import datetime
import hashlib
import json
from pathlib import Path

# 产物名与给人看的名字。文件在 --dist 底下；CI 里会把产物改成这些名字。
ARTIFACTS = [
    ("Windows 小包（NSIS）", "InkDown-small-setup.exe"),
    ("Windows 完整包（NSIS）", "InkDown-full-setup.exe"),
    ("Windows 小包（MSI）", "InkDown-small.msi"),
    ("Windows 完整包（MSI）", "InkDown-full.msi"),
    ("Android 小包", "app-small.apk"),
    ("Android 完整包", "app-debug.apk"),
]


def sha256_of(path: Path) -> str:
    """文件的 SHA-256。一块一块读，不整个装进内存。"""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description="写更新清单 latest.json")
    parser.add_argument("--version", required=True, help="版本号，比如 0.1.0-beta.2")
    parser.add_argument("--notes", default="", help="发行说明")
    parser.add_argument("--repo", required=True, help="仓库地址，用来拼下载地址")
    parser.add_argument("--tag", required=True, help="这次发布的 tag")
    parser.add_argument("--dist", default="dist", help="产物目录")
    parser.add_argument("--out", default="latest.json", help="清单写到哪")
    args = parser.parse_args()

    dist = Path(args.dist)
    repo = args.repo.rstrip("/")

    downloads = []
    for label, name in ARTIFACTS:
        path = dist / name
        if not path.is_file():
            print(f"[update] 没有 {name}，这一项不写进清单")
            continue
        downloads.append(
            {
                "label": label,
                "url": f"{repo}/releases/download/{args.tag}/{name}",
                "size": path.stat().st_size,
                "sha256": sha256_of(path),
            }
        )

    manifest = {
        "version": args.version,
        "notes": args.notes.strip(),
        "publishedAt": datetime.date.today().isoformat(),
        "downloads": downloads,
    }

    out = Path(args.out)
    out.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"[update] 清单：{out}（版本 {args.version}，{len(downloads)} 个下载项）")
    for item in downloads:
        print(f"         {item['label']}  {item['size'] / 1048576:.1f} MB")


if __name__ == "__main__":
    main()

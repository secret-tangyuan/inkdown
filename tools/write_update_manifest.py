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

CI 里产物直接挂在 Release 上（不走 Actions 的产物存储，那个有配额），
哈希由 tools/hash_artifacts.py 算好，这时用 --hashes 指向那些 JSON。
"""

import argparse
import sys
import datetime
import hashlib
import json
from pathlib import Path

# 输出编码：Windows 的默认编码是 cp1252，打印中文会抛 UnicodeEncodeError。
sys.path.insert(0, str(Path(__file__).resolve().parent))
from console import use_utf8  # noqa: E402

use_utf8()

# 产物名与给人看的名字。文件在 --dist 底下；CI 里会把产物改成这些名字。
ARTIFACTS = [
    ("Windows 小包（NSIS）", "InkDown-small-setup.exe"),
    ("Windows 完整包（NSIS）", "InkDown-full-setup.exe"),
    ("Windows 小包（MSI）", "InkDown-small.msi"),
    ("Windows 完整包（MSI）", "InkDown-full.msi"),
    ("Android 小包", "InkDown-small.apk"),
    ("Android 完整包", "InkDown-full.apk"),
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
    parser.add_argument(
        "--hashes",
        default="",
        help="哈希 JSON 的目录或文件（CI 里用；不给就从 --dist 里现算）",
    )
    parser.add_argument("--out", default="latest.json", help="清单写到哪")
    args = parser.parse_args()

    repo = args.repo.rstrip("/")
    entries: dict[str, dict] = {}

    if args.hashes:
        # CI 里产物太大，走 Actions 的产物存储会撞配额：
        # 产物直接挂到 Release，哈希由 tools/hash_artifacts.py 算好传下来。
        source = Path(args.hashes)
        files = sorted(source.glob("hashes-*.json")) if source.is_dir() else [source]
        for path in files:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(loaded, list):
                print(f"[update] {path.name} 不是哈希清单，跳过")
                continue
            for item in loaded:
                entries[item["name"]] = item
    else:
        dist = Path(args.dist)
        for _, name in ARTIFACTS:
            path = dist / name
            if not path.is_file():
                continue
            entries[name] = {
                "name": name,
                "size": path.stat().st_size,
                "sha256": sha256_of(path),
            }

    downloads = []
    for label, name in ARTIFACTS:
        entry = entries.get(name)
        if entry is None:
            print(f"[update] 没有 {name}，这一项不写进清单")
            continue
        downloads.append(
            {
                "label": label,
                "url": f"{repo}/releases/download/{args.tag}/{name}",
                "size": entry["size"],
                "sha256": entry["sha256"],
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

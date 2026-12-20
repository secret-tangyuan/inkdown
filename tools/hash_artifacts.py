#!/usr/bin/env python3
"""算产物的 SHA-256，输出 JSON。

CI 里产物太大（完整包六百多兆），走 Actions 的产物存储会撞上仓库的存储配额
（"Artifact storage quota has been hit"），所以产物直接挂到 Release，
哈希用这份小 JSON 传下去。

用法：

    python tools/hash_artifacts.py --out dist/hashes-desktop.json 路径 路径 ...
"""

import argparse
import sys
import hashlib
import json
from pathlib import Path

# 输出编码：Windows 的默认编码是 cp1252，打印中文会抛 UnicodeEncodeError。
sys.path.insert(0, str(Path(__file__).resolve().parent))
from console import use_utf8  # noqa: E402

use_utf8()


def sha256_of(path: Path) -> str:
    """文件的 SHA-256。一块一块读，不整个装进内存。"""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description="算产物的 SHA-256")
    parser.add_argument("--out", required=True, help="JSON 写到哪")
    parser.add_argument("files", nargs="+", help="产物路径")
    args = parser.parse_args()

    entries = []
    for name in args.files:
        path = Path(name)
        if not path.is_file():
            raise SystemExit(f"文件不存在：{path}")
        entries.append(
            {
                "name": path.name,
                "size": path.stat().st_size,
                "sha256": sha256_of(path),
            }
        )

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"[hash] {out}：{len(entries)} 个产物")
    for entry in entries:
        print(f"       {entry['name']}  {entry['size'] / 1048576:.1f} MB  {entry['sha256'][:16]}…")


if __name__ == "__main__":
    main()

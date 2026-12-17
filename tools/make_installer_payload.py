#!/usr/bin/env python
"""把要装的东西打成安装器的 payload。

安装器（Tauri 应用）自己不带文件，它装的是这个 zip：

    manifest.json          清单：每个文件的路径、大小、sha256
    app/inkdown-desktop.exe 应用本体
    app/web/…              前端产物（Tauri 把前端嵌进 exe，但部分资源仍是外部文件）
    models/*.gguf          模型权重（完整包才有）
    inference/…            推理运行库（完整包才有）
    licenses/…             第三方许可文本

用法：
    python tools/make_installer_payload.py --out dist/payload.zip
    python tools/make_installer_payload.py --out dist/payload-full.zip --with-models
"""

from __future__ import annotations

import argparse
import hashlib
import json
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def collect(app_exe: Path, web: Path, models: list[Path], inference: Path | None):
    """收集要装的文件：[(归档内路径, 源文件)]"""
    items: list[tuple[str, Path]] = []
    if not app_exe.exists():
        raise SystemExit(f"找不到应用本体：{app_exe}（先跑 cargo build --release）")
    items.append(("app/inkdown-desktop.exe", app_exe))

    if web.exists():
        for path in sorted(web.rglob("*")):
            if path.is_file():
                items.append((f"app/web/{path.relative_to(web).as_posix()}", path))

    # 模型散在几个地方（权重在 models/out，投影文件在 data/raw/models），
    # 一个目录一个目录地收，名字冲突了就不收（同名的话挑第一个）
    seen: set[str] = set()
    for model_dir in models:
        if not model_dir.exists():
            print(f"[installer] 跳过没有的模型目录 {model_dir}")
            continue
        for path in sorted(model_dir.rglob("*")):
            if not path.is_file():
                continue
            name = path.name
            if name in seen:
                print(f"[installer] 模型重名，跳过 {path}")
                continue
            seen.add(name)
            items.append((f"models/{name}", path))

    if inference and inference.exists():
        for path in sorted(inference.rglob("*")):
            if path.is_file():
                items.append((f"inference/{path.relative_to(inference).as_posix()}", path))

    return items


def main() -> None:
    parser = argparse.ArgumentParser(description="打包安装器的 payload")
    parser.add_argument("--out", required=True, help="输出的 zip")
    parser.add_argument(
        "--app-exe",
        default=str(REPO / "apps/desktop/src-tauri/target/release/inkdown-desktop.exe"),
        help="应用本体",
    )
    parser.add_argument("--web", default=str(REPO / "apps/web/dist"), help="前端产物目录")
    parser.add_argument(
        "--models",
        default=None,
        help="模型权重目录，可用逗号分隔多个（权重与投影文件常不在同一个地方）",
    )
    parser.add_argument(
        "--inference",
        default=None,
        help="推理运行库目录（llama-server 等）",
    )
    parser.add_argument("--version", default="0.1.0-2", help="版本号")
    args = parser.parse_args()

    model_dirs = [Path(m) for m in args.models.split(",") if m.strip()] if args.models else []
    items = collect(
        Path(args.app_exe),
        Path(args.web),
        model_dirs,
        Path(args.inference) if args.inference else None,
    )

    files = []
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for name, src in items:
            zf.write(src, name)
            files.append({"path": name, "size": src.stat().st_size, "sha256": sha256(src)})

        manifest = {"version": args.version, "files": files}
        zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))

    total = sum(f["size"] for f in files)
    print(f"[installer] payload: {len(files)} 个文件，{total / 1048576:.0f} MB → {out}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""把运行时资源打成发布件，写出资源清单 resources.json。

小安装包里没有模型：权重与推理运行库在第一次使用时下载。
两端共用一份清单，地址拼法是"基址 + 文件名"，所以基址可以换成自己的服务器。

要做的事：

1. 把 llama 运行库打成 `llama-win-x64.zip`（只留 llama-server 真正要的那些文件）
2. 算每个文件的字节数与 sha256
3. 写出 `resources.json`
4. 可选：把产物传到一个 release 上（`gh release upload`）

用法：

    python tools/pack_resources.py --out dist/resources
    python tools/pack_resources.py --out dist/resources --upload resources-v1

依赖：
    --runtime   llama 运行库目录（要含 llama-server.exe 与它需要的 dll）
    --model     多模态主模型
    --mmproj    视觉投影器
"""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

# 输出编码：Windows 的默认编码是 cp1252，打印中文会抛 UnicodeEncodeError。
sys.path.insert(0, str(Path(__file__).resolve().parent))
from console import use_utf8  # noqa: E402

use_utf8()

# llama-server 在 Windows 上真正要的文件。
# 发布包里还有一堆别的工具（bench、cli、rpc 之类），用不上就别带。
RUNTIME_FILES = [
    "llama-server.exe",
    "llama-server-impl.dll",
    "llama-common.dll",
    "llama.dll",
    "mtmd.dll",
    "ggml.dll",
    "ggml-base.dll",
    "libomp.dll",
]

# 兜底的运行库文件名（不同版本可能改名）
RUNTIME_FALLBACK = ["llama-server", "libllama-server-impl.so", "libllama-common.so"]


def sha256_of(path: Path) -> str:
    """文件的 sha256（十六进制，小写）。"""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def collect_runtime(runtime: Path) -> list[Path]:
    """挑出运行库要的文件：固定的那几个，加上所有 ggml-cpu-*.dll。

    CPU 后端是动态加载的：运行库起来时扫自己所在目录，找 ggml-cpu- 开头的库
    dlopen，缺一个就等于没有 CPU 后端。所以这些 dll 一个都不能少。
    """
    if not runtime.is_dir():
        raise SystemExit(f"运行库目录不存在：{runtime}")

    picked: list[Path] = []
    for name in RUNTIME_FILES:
        path = runtime / name
        if path.is_file():
            picked.append(path)

    if not picked:
        # 非 Windows 的发布包：名字不一样
        for name in RUNTIME_FALLBACK:
            path = runtime / name
            if path.is_file():
                picked.append(path)

    if not picked:
        raise SystemExit(f"{runtime} 里没找到运行库文件")

    picked.extend(sorted(runtime.glob("ggml-cpu-*.dll")))
    picked.extend(sorted(runtime.glob("libggml-cpu-*.so")))
    picked.extend(sorted(runtime.glob("libggml-cpu-*.dylib")))

    # 去重（同一个文件可能被列两次）
    seen: set[Path] = set()
    out: list[Path] = []
    for path in picked:
        if path in seen:
            continue
        seen.add(path)
        out.append(path)
    return out


def make_zip(runtime: Path, zip_path: Path) -> list[Path]:
    """把运行库打成 zip（文件在压缩包根目录，不带目录层）。

    llama.cpp 的 MIT 许可文本一起打进去：MIT 要求再分发时把版权声明与
    许可声明一并交给接收方，运行库单独下走时也得带着它。
    """
    files = collect_runtime(runtime)
    zip_path.parent.mkdir(parents=True, exist_ok=True)
    license_src = Path(__file__).resolve().parent.parent / "licenses" / "llama.cpp-LICENSE.txt"
    if not license_src.is_file():
        raise SystemExit(f"缺少许可文本：{license_src}")
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for path in files:
            archive.write(path, arcname=path.name)
        archive.write(license_src, arcname="LICENSE-llama.cpp.txt")
    return files


def entry(name: str, path: Path, **extra) -> dict:
    """清单里的一个文件。"""
    item = {"name": name, "size": path.stat().st_size, "sha256": sha256_of(path)}
    item.update(extra)
    return item


def build_manifest(out: Path, runtime: Path, model: Path, mmproj: Path) -> dict:
    """准备产物并写出 resources.json。"""
    out.mkdir(parents=True, exist_ok=True)

    zip_path = out / "llama-win-x64.zip"
    runtime_files = make_zip(runtime, zip_path)
    print(f"[resources] 运行库压缩包：{zip_path.name}（{len(runtime_files)} 个文件）")

    # 权重直接放，不压缩：gguf 本来就压不动，压了只是白费 CPU
    files = []
    for name, path, extra in (
        ("llama-win-x64.zip", zip_path, {"unzip": True, "platforms": ["desktop"],
                                         "bundled": "llama-server.exe"}),
        ("vlm-v2-q4.gguf", model, {"bundled": "vlm-v2-q4.gguf"}),
        ("mmproj-Qwen3.5-0.8B-Q8_0.gguf", mmproj,
         {"bundled": "mmproj-Qwen3.5-0.8B-Q8_0.gguf"}),
    ):
        files.append(entry(name, path, **extra))

    manifest = {"version": "resources-v1", "files": files}
    manifest_path = out / "resources.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
                              encoding="utf-8")
    print(f"[resources] 清单：{manifest_path}")

    total = sum(f["size"] for f in files)
    print(f"[resources] 合计 {total / 1048576:.0f} MB")
    return manifest


def upload(out: Path, tag: str) -> None:
    """把产物传到 release 上。"""
    manifest = json.loads((out / "resources.json").read_text(encoding="utf-8"))
    names = [f["name"] for f in manifest["files"]] + ["resources.json"]
    args = ["gh", "release", "upload", tag, "--clobber"]
    for name in names:
        args.append(str(out / name))
    print(f"[resources] 上传到 release {tag}")
    subprocess.run(args, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="打运行时资源包并写清单")
    parser.add_argument("--runtime", default="apps/desktop/src-tauri/resources/inference",
                        help="llama 运行库目录")
    parser.add_argument("--model", default="models/out/vlm-v2-q4.gguf", help="多模态主模型")
    parser.add_argument("--mmproj", default="data/raw/models/mmproj-Qwen3.5-0.8B-Q8_0.gguf",
                        help="视觉投影器")
    parser.add_argument("--out", default="dist/resources", help="产物目录")
    parser.add_argument("--upload", metavar="TAG", help="传到这个 release（要装了 gh）")
    args = parser.parse_args()

    runtime = Path(args.runtime)
    model = Path(args.model)
    mmproj = Path(args.mmproj)
    for path in (model, mmproj):
        if not path.is_file():
            raise SystemExit(f"文件不存在：{path}")

    out = Path(args.out)
    build_manifest(out, runtime, model, mmproj)
    if args.upload:
        upload(out, args.upload)


if __name__ == "__main__":
    main()

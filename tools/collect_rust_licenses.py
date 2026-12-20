#!/usr/bin/env python
"""收集 Rust 依赖的许可文本（打包时生成）。

桌面端与安装器各链入四百多个 crate，它们随产品一起分发。
MIT / Apache-2.0 / BSD / Zlib 这些许可都要求再分发时把许可文本一并交给接收方，
所以打包时要生成一份完整的清单与文本。

做法：

1. 读 apps/desktop/src-tauri/Cargo.lock 与 apps/installer/src-tauri/Cargo.lock，
   取出每个 crate 的名字与版本（本项目自己的包不算）。
2. 在本机 cargo 缓存里找该 crate 的源码：
   ~/.cargo/registry/cache/*/<name>-<version>.crate （`cargo fetch` 下载的包）
   或 ~/.cargo/registry/src/*/<name>-<version>/ （编译时解开的源码）。
   读它的 Cargo.toml 拿 license 字段（写 license-file 的用那个文件）。
3. 把 crate 里的许可文本（LICENSE* / COPYING* / NOTICE* / UNLICENSE*，
   大小写不敏感）收进 dist/licenses-rust/<name>-<version>/。
4. 生成 dist/licenses-rust/THIRD_PARTY_RUST.md：一张表（crate、版本、许可、来源）。

**缺任何一个 crate 就报错退出**（非零退出码）：
发布时宁可失败，也不要打出一个缺许可文本的包。

用法：
    python tools/collect_rust_licenses.py
    python tools/collect_rust_licenses.py --out dist/licenses-rust
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tomllib
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

# Windows 的默认输出编码是 cp1252，打印中文会抛 UnicodeEncodeError。
# 这两个脚本要输出中文，编码得自己定下来。
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (OSError, ValueError):
            pass

# 本项目自己的包（workspace 成员，锁文件里没有 source）
OWN_PACKAGES = {"inkdown-desktop", "inkdown-installer"}

LOCKS = [
    REPO / "apps/desktop/src-tauri/Cargo.lock",
    REPO / "apps/installer/src-tauri/Cargo.lock",
]

# 许可文本的文件名：大小写不敏感
LICENSE_FILE_RE = re.compile(r"^(license|licence|copying|notice|unlicense)", re.IGNORECASE)

# 仓库里已有的、可直接复用的标准许可文本（文件名 -> SPDX 名字）
CANONICAL_TEXTS = {
    "Apache-2.0.txt": "Apache-2.0",
    "MPL-2.0.txt": "MPL-2.0",
    "Unicode-3.0.txt": "Unicode-3.0",
}


def cargo_home() -> Path:
    return Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo"))


def crate_index() -> dict[str, dict]:
    """本机 cargo 缓存里的 crate：<name>-<version> -> {"tar": 路径, "dir": 路径}

    tar 是 `cargo fetch` 下载的 .crate 包（所有平台的 crate 都在那儿），
    dir 是编译时解开的源码目录（只有当前平台的）。
    优先用 dir —— 那是真正参与编译的代码。
    """
    home = cargo_home()
    index: dict[str, dict] = {}
    for cache in sorted((home / "registry" / "cache").glob("*")):
        if not cache.is_dir():
            continue
        for crate in cache.glob("*.crate"):
            index.setdefault(crate.name[:-len(".crate")], {})["tar"] = crate
    for src in sorted((home / "registry" / "src").glob("*")):
        if not src.is_dir():
            continue
        for crate in src.iterdir():
            if crate.is_dir():
                index.setdefault(crate.name, {})["dir"] = crate
    return index


def lock_packages(lock: Path) -> list[tuple[str, str]]:
    """锁文件里的第三方 crate：[(name, version)]"""
    with lock.open("rb") as f:
        data = tomllib.load(f)
    out: list[tuple[str, str]] = []
    for pkg in data.get("package", []):
        name = pkg["name"]
        if name in OWN_PACKAGES:
            continue
        if not pkg.get("source"):
            # workspace 内的本地包，不是第三方
            continue
        out.append((name, pkg["version"]))
    return out


def read_manifest(text: str) -> tuple[str | None, str | None]:
    """Cargo.toml 里的 (license, license-file)"""
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError:
        return (None, None)
    pkg = data.get("package")
    if not isinstance(pkg, dict):
        return (None, None)
    lic = pkg.get("license")
    lic_file = pkg.get("license-file")
    return (lic if isinstance(lic, str) else None,
            lic_file if isinstance(lic_file, str) else None)


class Crate:
    """一个 crate 的许可文本来源：解开的源码目录，或 .crate 压缩包"""

    def __init__(self, name: str, version: str, entry: dict):
        self.name = name
        self.version = version
        self.dir: Path | None = entry.get("dir")
        self.tar: Path | None = entry.get("tar")

    @property
    def root(self) -> str:
        """压缩包里的根目录名"""
        return f"{self.name}-{self.version}"

    def manifest(self) -> tuple[str | None, str | None]:
        """(license, license-file)"""
        if self.dir:
            for candidate in (self.dir / "Cargo.toml", self.dir / "Cargo.toml.orig"):
                if candidate.exists():
                    lic, lf = read_manifest(candidate.read_text(encoding="utf-8", errors="replace"))
                    if lic or lf:
                        return (lic, lf)
            return (None, None)
        if self.tar:
            try:
                with tarfile.open(self.tar, "r:gz") as tf:
                    for suffix in ("Cargo.toml", "Cargo.toml.orig"):
                        member = tf.getmember(f"{self.root}/{suffix}")
                        handle = tf.extractfile(member)
                        if handle is None:
                            continue
                        lic, lf = read_manifest(handle.read().decode("utf-8", errors="replace"))
                        if lic or lf:
                            return (lic, lf)
            except (KeyError, tarfile.TarError, OSError):
                return (None, None)
        return (None, None)

    def license_files(self) -> list[tuple[str, bytes]]:
        """[(文件名, 内容)] —— crate 里的许可文本"""
        out: list[tuple[str, bytes]] = []
        if self.dir:
            for path in sorted(self.dir.rglob("*")):
                if path.is_file() and LICENSE_FILE_RE.match(path.name):
                    out.append((path.name, path.read_bytes()))
            return out
        if self.tar:
            try:
                with tarfile.open(self.tar, "r:gz") as tf:
                    for member in tf.getmembers():
                        if not member.isfile():
                            continue
                        base = member.name.rsplit("/", 1)[-1]
                        if not LICENSE_FILE_RE.match(base):
                            continue
                        handle = tf.extractfile(member)
                        if handle is None:
                            continue
                        out.append((base, handle.read()))
            except (tarfile.TarError, OSError):
                return out
        return out

    def license_file(self, rel: str) -> bytes | None:
        """license-file 指向的那个文件的内容"""
        if self.dir:
            path = self.dir / rel
            return path.read_bytes() if path.is_file() else None
        if self.tar:
            try:
                with tarfile.open(self.tar, "r:gz") as tf:
                    handle = tf.extractfile(f"{self.root}/{rel}")
                    return handle.read() if handle else None
            except (KeyError, tarfile.TarError, OSError):
                return None
        return None


def spdx_names(expression: str | None) -> list[str]:
    """从 license 表达式里取出 SPDX 名字（够用就好，不求完备）"""
    if not expression:
        return []
    names: list[str] = []
    for part in re.split(r"\s+OR\s+|\s+AND\s+|\s+/\s+", expression):
        part = part.strip().strip("()")
        if not part:
            continue
        part = part.split(" WITH ")[0].strip()
        if part and part not in names:
            names.append(part)
    return names


def cargo_fetch(locks: list[Path]) -> bool:
    """缺 crate 时先让 cargo 把锁文件里的依赖都拉下来。

    `cargo build` 只拉当前平台要用的那些，锁文件里其它平台的 crate
    （macOS 的 objc2、安卓的 ndk…）不会进缓存。
    """
    cargo = shutil.which("cargo")
    if not cargo:
        candidate = cargo_home() / "bin" / ("cargo.exe" if os.name == "nt" else "cargo")
        cargo = str(candidate) if candidate.exists() else None
    if not cargo:
        print("[licenses] 找不到 cargo，先装好 Rust 工具链。", file=sys.stderr)
        return False

    ok = True
    for lock in locks:
        manifest = lock.parent / "Cargo.toml"
        if not manifest.exists():
            continue
        print(f"[licenses] cargo fetch --manifest-path {manifest}")
        try:
            subprocess.run([cargo, "fetch", "--locked", "--manifest-path", str(manifest)],
                           check=True)
        except (subprocess.CalledProcessError, OSError) as exc:
            print(f"[licenses] cargo fetch 失败：{exc}", file=sys.stderr)
            ok = False
    return ok


def collect(
    out_dir: Path,
    repo: Path = REPO,
    locks: list[Path] | None = None,
    fetch: bool = True,
) -> dict:
    """收集许可文本到 out_dir，返回统计信息"""
    locks = locks or [repo / p for p in (
        "apps/desktop/src-tauri/Cargo.lock",
        "apps/installer/src-tauri/Cargo.lock",
    )]
    wanted: set[tuple[str, str]] = set()
    for lock in locks:
        if not lock.exists():
            raise SystemExit(f"找不到锁文件：{lock}")
        for name, version in lock_packages(lock):
            wanted.add((name, version))

    index = crate_index()
    if not index and fetch:
        # 缓存整个是空的（干净的 CI 环境）：先让 cargo 把锁文件里的依赖拉下来，
        # 再看还缺哪些。以前这里直接退出，CI 上第一次跑就撞上了。
        if cargo_fetch(locks):
            index = crate_index()
    if not index:
        raise SystemExit(
            "本机 cargo 缓存里没有 crate（~/.cargo/registry/cache 是空的），"
            "cargo fetch 也没能拉下来。先跑一次 cargo fetch 或 cargo build。"
        )

    missing = [f"{n}-{v}" for (n, v) in sorted(wanted) if f"{n}-{v}" not in index]
    if missing and fetch:
        # 锁文件里的 crate 未必都在本机缓存里（cargo build 只拉当前平台要用的）
        if cargo_fetch(locks):
            index = crate_index()
            missing = [f"{n}-{v}" for (n, v) in sorted(wanted) if f"{n}-{v}" not in index]
    if missing:
        # 先失败再写文件：输出目录里不留半份清单
        print("[licenses] 本机 cargo 缓存里找不到这些 crate：", file=sys.stderr)
        for key in missing:
            print(f"    {key}", file=sys.stderr)
        print("[licenses] 先跑 cargo fetch 补齐，再重新生成。", file=sys.stderr)
        raise SystemExit(1)

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    canonical = {spdx: (repo / "licenses" / name) for name, spdx in CANONICAL_TEXTS.items()
                 if (repo / "licenses" / name).exists()}

    no_text: list[tuple[str, str, str | None]] = []
    rows: list[dict] = []
    copied_files = 0

    for (name, version) in sorted(wanted):
        key = f"{name}-{version}"
        crate = Crate(name, version, index[key])

        target = out_dir / key
        target.mkdir(parents=True, exist_ok=True)

        expression, license_file = crate.manifest()
        entries: list[str] = []
        seen_names: set[str] = set()
        for filename, content in crate.license_files():
            if filename in seen_names:
                continue
            seen_names.add(filename)
            (target / filename).write_bytes(content)
            entries.append(filename)
            copied_files += 1

        # license-file 指向的文件（上面的扫描一般已经收进来了，保险起见单独取）
        if license_file:
            extra = crate.license_file(license_file)
            if extra is not None:
                base = license_file.rsplit("/", 1)[-1]
                if base not in seen_names:
                    (target / base).write_bytes(extra)
                    entries.append(base)
                    seen_names.add(base)
                    copied_files += 1

        if not entries:
            # crate 的发布包里没带许可文本：写一份说明，指明许可表达式与上游地址，
            # 并把仓库里已有的标准文本（Apache-2.0 / MPL-2.0 / Unicode-3.0）带上
            names = spdx_names(expression)
            for spdx, path in canonical.items():
                if spdx in names:
                    shutil.copyfile(path, target / path.name)
                    entries.append(path.name)
                    copied_files += 1
            notice = target / "NO-LICENSE-TEXT-IN-PACKAGE.txt"
            notice.write_text(
                f"{name} {version}\n\n"
                f"这个 crate 的发布包里没有随附许可文本文件，"
                f"它声明的许可是：{expression or '（未声明）'}\n\n"
                f"上游：https://crates.io/crates/{name}/{version}\n"
                f"源码仓库见 crates.io 上该页面的 Repository 链接。\n"
                f"发布包里已有的标准许可文本见同目录下的其他文件。\n",
                encoding="utf-8",
            )
            entries.append(notice.name)
            no_text.append((name, version, expression))

        rows.append({
            "name": name,
            "version": version,
            "license": expression or "（未声明）",
            "files": sorted(entries),
        })

    write_rust_table(out_dir / "THIRD_PARTY_RUST.md", rows)

    summary = {
        "crates": len(rows),
        "missing": missing,
        "no_text": no_text,
        "files": copied_files + len(rows),  # 每个 crate 至少一个说明文件
        "rows": rows,
    }
    return summary


def write_rust_table(path: Path, rows: list[dict]) -> None:
    lines = [
        "# Rust 依赖的许可",
        "",
        "这个清单在**打包时**由 `tools/collect_rust_licenses.py` 生成，",
        "内容对应构建时锁定的 crate 版本。",
        "每个 crate 的许可文本在同目录的 `<crate>-<version>/` 下。",
        "",
        "| crate | 版本 | 许可 | 许可文本 | 来源 |",
        "| --- | --- | --- | --- | --- |",
    ]
    for row in rows:
        files = "、".join(f"`{f}`" for f in row["files"])
        lines.append(
            f"| {row['name']} | {row['version']} | {row['license']} | "
            f"{files} | <https://crates.io/crates/{row['name']}/{row['version']}> |"
        )
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="收集 Rust 依赖的许可文本")
    parser.add_argument(
        "--out",
        default=str(REPO / "dist/licenses-rust"),
        help="输出目录（默认 dist/licenses-rust）",
    )
    parser.add_argument(
        "--no-fetch",
        action="store_true",
        help="缺 crate 时不跑 cargo fetch（直接失败）",
    )
    args = parser.parse_args()

    out_dir = Path(args.out)
    summary = collect(out_dir, fetch=not args.no_fetch)

    print(f"[licenses] Rust 依赖 {summary['crates']} 个，"
          f"许可文本 {summary['files']} 个文件 → {out_dir}")
    if summary["no_text"]:
        print(f"[licenses] 其中 {len(summary['no_text'])} 个 crate 的发布包里没有许可文本，"
              f"已写说明文件（NO-LICENSE-TEXT-IN-PACKAGE.txt）：")
        for name, version, expression in summary["no_text"]:
            print(f"    {name} {version}（{expression}）")
    table = out_dir / "THIRD_PARTY_RUST.md"
    print(f"[licenses] 清单 → {table}")
    # 统计另写一份，不放进随包分发的目录里
    (out_dir.parent / f"{out_dir.name}-summary.json").write_text(
        json.dumps({k: v for k, v in summary.items() if k != "rows"},
                   ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()

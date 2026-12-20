#!/usr/bin/env python
"""收集 npm 生产依赖的许可文本（打包时生成）。

前端产物里内联了图标（@tabler/icons）、端上跑着 onnxruntime-web，
安卓 APK 里还有 Capacitor 的原生代码 —— 这些都随产品一起分发，
MIT / Apache-2.0 都要求再分发时把许可文本一并交给接收方。

做法：

1. 从根目录与各 workspace 的 package.json 的 `dependencies` 出发
   （**不是** devDependencies —— 那些只在本机开发时用，不进包）。
2. 在 package-lock.json 的 `packages` 里找到对应条目拿版本与许可，
   并顺着依赖关系把传递依赖也收进来（它们同样进包）。
3. 从 node_modules/<包名>/ 下把 LICENSE* / NOTICE* / COPYING* 拷进
   dist/licenses-npm/<包名>/。
4. 生成 dist/licenses-npm/THIRD_PARTY_NPM.md：一张表。

用法：
    python tools/collect_npm_licenses.py
    python tools/collect_npm_licenses.py --out dist/licenses-npm
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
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

# 许可文本的文件名：大小写不敏感
LICENSE_FILE_RE = re.compile(r"^(license|licence|copying|notice)", re.IGNORECASE)

# 明确要收进来的包：它们的代码进 APK 或前端产物
EXPLICIT = ["@capacitor/core", "@capacitor/android"]

# workspace 内部的包（本项目自己的），不是第三方
INTERNAL_PREFIX = "@inkdown/"


def workspace_dirs(repo: Path) -> list[tuple[str, Path]]:
    """(package-lock 里的路径前缀, 目录) —— 根目录与各 workspace"""
    out: list[tuple[str, Path]] = [("", repo)]
    pkg = json.loads((repo / "package.json").read_text(encoding="utf-8"))
    for pattern in pkg.get("workspaces", []):
        for match in sorted(repo.glob(pattern)):
            if (match / "package.json").exists():
                out.append((match.relative_to(repo).as_posix(), match))
    return out


def production_roots(repo: Path) -> tuple[dict[str, set[str]], list[str]]:
    """({包名: 来自哪个 workspace}, workspace 的路径前缀列表)"""
    roots: dict[str, set[str]] = {}
    prefixes: list[str] = []
    for prefix, ws in workspace_dirs(repo):
        data = json.loads((ws / "package.json").read_text(encoding="utf-8"))
        for name in data.get("dependencies", {}):
            if name.startswith(INTERNAL_PREFIX):
                continue
            roots.setdefault(name, set()).add(ws.name)
            if prefix and prefix not in prefixes:
                prefixes.append(prefix)
    return roots, prefixes


def base_dirs(from_path: str) -> list[str]:
    """从一个包的落点出发，逐层往上的查找目录（npm 的就近查找规则）"""
    if not from_path:
        return [""]
    dirs: list[str] = []
    cur = from_path
    while cur:
        dirs.append(cur)
        idx = cur.rfind("/node_modules/")
        if idx == -1:
            break
        cur = cur[:idx]
    dirs.append("")
    return dirs


def resolve(packages: dict, from_path: str, name: str) -> str | None:
    """在 package-lock 的 packages 里找依赖的落点"""
    for base in base_dirs(from_path):
        candidate = f"{base}/node_modules/{name}" if base else f"node_modules/{name}"
        if candidate in packages:
            return candidate
    return None


def resolve_root(packages: dict, name: str, workspaces: list[str]) -> str | None:
    """找一个直接依赖的落点：先按 workspace 各自的目录找，再退回根目录"""
    for ws in workspaces:
        found = resolve(packages, ws, name)
        if found:
            return found
    return resolve(packages, "", name)


def collect_closure(packages: dict, roots: dict[str, set[str]], prefixes: list[str]) -> dict[str, dict]:
    """{包名: {version, license, path, from}}"""
    found: dict[str, dict] = {}
    queue: list[tuple[str, str]] = []
    for name in sorted(roots):
        path = resolve_root(packages, name, prefixes)
        if path is None:
            continue
        queue.append((path, name))

    seen_paths: set[str] = set()
    while queue:
        path, name = queue.pop(0)
        if path in seen_paths:
            continue
        seen_paths.add(path)
        entry = packages.get(path, {})
        version = entry.get("version")
        if version is None:
            # workspace 内的链接（lerna/npm workspaces 装的符号链接）
            continue
        record = found.setdefault(name, {
            "name": name,
            "version": version,
            "license": entry.get("license") or entry.get("licenses"),
            "path": path,
            "from": sorted(roots.get(name, {"(传递依赖)"})),
        })
        for dep in list(entry.get("dependencies", {})) + list(entry.get("optionalDependencies", {})):
            dep_path = resolve(packages, path, dep)
            if dep_path and dep_path not in seen_paths:
                queue.append((dep_path, dep))
    return found


def license_files(pkg_dir: Path) -> list[Path]:
    found: list[Path] = []
    for path in sorted(pkg_dir.iterdir()):
        if path.is_file() and LICENSE_FILE_RE.match(path.name):
            found.append(path)
    return found


def collect(out_dir: Path, repo: Path = REPO) -> dict:
    lock_path = repo / "package-lock.json"
    if not lock_path.exists():
        raise SystemExit(f"找不到 {lock_path}")
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    packages = lock.get("packages", {})

    roots, prefixes = production_roots(repo)
    missing_roots = [name for name in roots if resolve_root(packages, name, prefixes) is None]
    found = collect_closure(packages, roots, prefixes)

    # 明确点名要收的包（Capacitor 的代码进 APK）
    for name in EXPLICIT:
        if name not in found:
            path = resolve_root(packages, name, prefixes)
            if path is None:
                raise SystemExit(f"package-lock.json 里找不到 {name}")
            entry = packages[path]
            found[name] = {
                "name": name,
                "version": entry.get("version"),
                "license": entry.get("license"),
                "path": path,
                "from": ["（明确指定）"],
            }

    # 包没装（node_modules 里没有）：收不到许可文本就不能算收齐了
    not_installed = [
        f"{name} {found[name]['version']}"
        for name in sorted(found)
        if not (repo / found[name]["path"]).is_dir()
    ]
    if not_installed:
        print("[licenses] node_modules 里找不到这些包：", file=sys.stderr)
        for item in not_installed:
            print(f"    {item}", file=sys.stderr)
        print("[licenses] 先跑 npm ci 再重新生成。", file=sys.stderr)
        raise SystemExit(1)

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    missing_text: list[str] = []
    rows: list[dict] = []
    file_count = 0
    for name in sorted(found):
        record = found[name]
        pkg_dir = repo / record["path"]
        target = out_dir / name
        target.mkdir(parents=True, exist_ok=True)
        texts = license_files(pkg_dir) if pkg_dir.is_dir() else []
        entries: list[str] = []
        for text in texts:
            shutil.copyfile(text, target / text.name)
            entries.append(text.name)
            file_count += 1
        if not entries:
            # 发布包里没有许可文本：不能就这么算了 ——
            # MIT 与 Apache-2.0 都要求把许可文本一并交给接收方。
            missing_text.append(f"{name} {record['version']}")
            notice = target / "NO-LICENSE-TEXT-IN-PACKAGE.txt"
            notice.write_text(
                f"{name} {record['version']}\n\n"
                f"这个包的发布目录里没有许可文本文件，"
                f"它声明的许可是：{record['license'] or '（未声明）'}\n\n"
                f"上游：https://www.npmjs.com/package/{name}\n",
                encoding="utf-8",
            )
            entries.append(notice.name)
            file_count += 1
        rows.append({
            "name": name,
            "version": record["version"],
            "license": record["license"] or "（未声明）",
            "files": sorted(entries),
            "from": record["from"],
            "direct": name in roots,
        })

    write_table(out_dir / "THIRD_PARTY_NPM.md", rows)

    return {
        "packages": len(rows),
        "files": file_count,
        "missing_text": missing_text,
        "missing_roots": missing_roots,
        "rows": rows,
    }


def write_table(path: Path, rows: list[dict]) -> None:
    lines = [
        "# npm 依赖的许可",
        "",
        "这个清单在**打包时**由 `tools/collect_npm_licenses.py` 生成，",
        "只收生产依赖（`dependencies`，不含 `devDependencies`）及其传递依赖。",
        "每个包的许可文本在同目录的 `<包名>/` 下。",
        "",
        "| 包 | 版本 | 许可 | 许可文本 | 直接依赖 |",
        "| --- | --- | --- | --- | --- |",
    ]
    for row in rows:
        files = "、".join(f"`{f}`" for f in row["files"]) or "（发布包里没有）"
        lines.append(
            f"| {row['name']} | {row['version']} | {row['license']} | "
            f"{files} | {'是' if row['direct'] else '否'} |"
        )
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="收集 npm 生产依赖的许可文本")
    parser.add_argument(
        "--out",
        default=str(REPO / "dist/licenses-npm"),
        help="输出目录（默认 dist/licenses-npm）",
    )
    args = parser.parse_args()

    out_dir = Path(args.out)
    summary = collect(out_dir)

    print(f"[licenses] npm 生产依赖 {summary['packages']} 个，"
          f"许可文本 {summary['files']} 个文件 → {out_dir}")
    if summary["missing_roots"]:
        print("[licenses] package-lock.json 里找不到这些直接依赖："
              + "、".join(summary["missing_roots"]), file=sys.stderr)
    if summary["missing_text"]:
        print("[licenses] 这些包的发布目录里没有许可文本文件："
              + "、".join(summary["missing_text"]), file=sys.stderr)
    print(f"[licenses] 清单 → {out_dir / 'THIRD_PARTY_NPM.md'}")
    # 统计另写一份，不放进随包分发的目录里
    (out_dir.parent / f"{out_dir.name}-summary.json").write_text(
        json.dumps({k: v for k, v in summary.items() if k != "rows"},
                   ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()

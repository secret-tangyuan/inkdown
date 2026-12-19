#!/usr/bin/env python
"""许可文本收集的测试。

仓库里没有 Python 测试的惯例（测试都在 vitest 里），
这个文件用标准库的 unittest，跑法：

    python -m unittest discover -s tools -p 'test_*.py'
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import collect_npm_licenses as npm
import collect_rust_licenses as rust
import make_installer_payload as payload


class TempRepo(unittest.TestCase):
    """搭一个最小的假仓库"""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def write(self, rel: str, text: str) -> Path:
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path


class RustCollectorTest(TempRepo):
    def test_lock_packages_skips_own_package(self):
        lock = self.write("Cargo.lock", """
[[package]]
name = "inkdown-desktop"
version = "0.1.0-2"

[[package]]
name = "some-crate"
version = "1.2.3"
source = "registry+https://github.com/rust-lang/crates.io-index"
""")
        self.assertEqual(rust.lock_packages(lock), [("some-crate", "1.2.3")])

    def test_spdx_names(self):
        self.assertEqual(
            rust.spdx_names("MIT OR Apache-2.0"),
            ["MIT", "Apache-2.0"],
        )
        self.assertEqual(rust.spdx_names(None), [])

    def test_license_files_case_insensitive(self):
        crate = self.root / "crate-1.0"
        crate.mkdir()
        (crate / "LICENSE-MIT").write_text("mit", encoding="utf-8")
        (crate / "notice").write_text("n", encoding="utf-8")
        (crate / "README.md").write_text("r", encoding="utf-8")
        c = rust.Crate("crate", "1.0", {"dir": crate})
        names = sorted(name for name, _ in c.license_files())
        self.assertEqual(names, ["LICENSE-MIT", "notice"])

    def test_manifest_from_directory(self):
        crate = self.root / "crate-2.0"
        crate.mkdir()
        (crate / "Cargo.toml").write_text(
            '[package]\nname = "crate"\nversion = "2.0"\n'
            'license = "MIT OR Apache-2.0"\nlicense-file = "LICENSE.txt"\n',
            encoding="utf-8",
        )
        c = rust.Crate("crate", "2.0", {"dir": crate})
        self.assertEqual(c.manifest(), ("MIT OR Apache-2.0", "LICENSE.txt"))

    def test_manifest_from_tarball(self):
        import io
        import tarfile

        crate = self.root / "crate-3.0.crate"
        with tarfile.open(crate, "w:gz") as tf:
            for name, body in (("Cargo.toml", '[package]\nlicense = "MIT"\n'),
                               ("LICENSE-MIT", "mit text")):
                data = body.encode("utf-8")
                info = tarfile.TarInfo(f"crate-3.0/{name}")
                info.size = len(data)
                tf.addfile(info, io.BytesIO(data))
        c = rust.Crate("crate", "3.0", {"tar": crate})
        self.assertEqual(c.manifest()[0], "MIT")
        self.assertEqual([n for n, _ in c.license_files()], ["LICENSE-MIT"])

    def test_missing_crate_fails_without_writing(self):
        lock = self.write("Cargo.lock", """
[[package]]
name = "not-cached"
version = "9.9.9"
source = "registry+https://github.com/rust-lang/crates.io-index"
""")
        out = self.root / "out"
        with self.assertRaises(SystemExit) as ctx:
            rust.collect(out, repo=self.root, locks=[lock], fetch=False)
        self.assertEqual(ctx.exception.code, 1)
        # 失败时输出目录里不留半份清单
        self.assertFalse(out.exists())


class NpmCollectorTest(TempRepo):
    def test_production_roots_only_dependencies(self):
        self.write("package.json", json.dumps({
            "name": "root",
            "private": True,
            "workspaces": ["packages/*"],
            "dependencies": {"prod-dep": "^1.0.0"},
            "devDependencies": {"dev-dep": "^1.0.0"},
        }))
        self.write("packages/a/package.json", json.dumps({
            "name": "@x/a",
            "dependencies": {"prod-dep": "^1.0.0", "@inkdown/core": "*"},
            "devDependencies": {"dev-dep": "^1.0.0"},
        }))
        roots, prefixes = npm.production_roots(self.root)
        self.assertIn("prod-dep", roots)
        self.assertNotIn("dev-dep", roots)
        # workspace 内部的包不算第三方
        self.assertNotIn("@inkdown/core", roots)
        self.assertIn("packages/a", prefixes)

    def test_resolve_walks_up_the_tree(self):
        packages = {
            "node_modules/tslib": {"version": "2.9.1"},
            "node_modules/@capacitor/core": {"version": "9.1.0"},
        }
        self.assertEqual(
            npm.resolve(packages, "node_modules/@capacitor/core", "tslib"),
            "node_modules/tslib",
        )
        self.assertIsNone(npm.resolve(packages, "node_modules/@capacitor/core", "nope"))


class PayloadTest(TempRepo):
    def test_collect_includes_licenses(self):
        exe = self.write("app.exe", "x")
        web = self.root / "web"
        web.mkdir()
        (web / "index.html").write_text("<html>", encoding="utf-8")
        licenses = self.root / "licenses"
        licenses.mkdir()
        (licenses / "Apache-2.0.txt").write_text("apache", encoding="utf-8")
        notices = self.write("THIRD_PARTY_NOTICES.md", "# notices")
        rust_dir = self.root / "licenses-rust"
        (rust_dir / "crate-1.0").mkdir(parents=True)
        (rust_dir / "crate-1.0" / "LICENSE").write_text("mit", encoding="utf-8")
        (rust_dir / "THIRD_PARTY_RUST.md").write_text("# rust", encoding="utf-8")
        npm_dir = self.root / "licenses-npm"
        (npm_dir / "pkg").mkdir(parents=True)
        (npm_dir / "pkg" / "LICENSE").write_text("mit", encoding="utf-8")

        items = payload.collect(
            exe, web, [], None,
            licenses, notices, rust_dir, npm_dir,
        )
        names = {name for name, _ in items}
        self.assertIn("licenses/Apache-2.0.txt", names)
        self.assertIn("licenses/THIRD_PARTY_NOTICES.md", names)
        self.assertIn("licenses/rust/THIRD_PARTY_RUST.md", names)
        self.assertIn("licenses/rust/crate-1.0/LICENSE", names)
        self.assertIn("licenses/npm/pkg/LICENSE", names)
        self.assertIn("app/web/index.html", names)

    def test_collect_without_license_dirs(self):
        exe = self.write("app.exe", "x")
        empty = self.root / "empty"
        empty.mkdir()
        items = payload.collect(exe, empty, [], None, None, None, None, None)
        names = {name for name, _ in items}
        self.assertEqual(names, {"app/inkdown-desktop.exe"})

    def test_collect_rejects_missing_exe(self):
        with self.assertRaises(SystemExit):
            payload.collect(self.root / "nope.exe", self.root, [], None)


if __name__ == "__main__":
    unittest.main()

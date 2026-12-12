# -*- coding: utf-8 -*-
"""从本地压缩包准备语料。

语料不进仓库，使用者自己准备好压缩包，本脚本负责解开、摆放、
清掉里面与训练无关的东西（说明文件、许可文本、评测工具）。压缩包
从哪儿来由使用者自己决定。

用法：

    python tools/prepare_corpus.py --archive <路径> --kind symbols-a
    python tools/prepare_corpus.py --archive <路径> --kind symbols-c

--kind 认这几样：

- ``symbols-a``：三个 csv（类别表 + 训练 + 测试），解开后放在
  ``data/raw/symbols-a``。
- ``symbols-c``：位图语料，csv 与 png 放在 ``data/raw/symbols-c``。

带 ``--noisy`` 时另解一份到 ``data/raw/<kind>-noise``，
那是给训练用的加噪副本；不带就只准备原样的一份。

包里与训练无关的东西一律丢掉 —— 训练只需要数据本身。
"""
import argparse
import os
import shutil
import sys
import tarfile
import zipfile

# 落地的目录名
DEFAULT_DIRS = {
    'symbols-a': 'data/raw/symbols-a',
    'symbols-c': 'data/raw/symbols-c',
}

# 这些扩展名是训练用得到的数据，其余的一律丢掉
DATA_SUFFIXES = ('.csv', '.png', '.inkml', '.json')


def is_data(name):
    low = name.lower()
    return any(low.endswith(sfx) for sfx in DATA_SUFFIXES)


def extract(archive, dest):
    """解出归档里训练用得到的那部分。"""
    os.makedirs(dest, exist_ok=True)
    n = 0
    if archive.endswith('.zip'):
        with zipfile.ZipFile(archive) as z:
            for info in z.infolist():
                if info.is_dir() or not is_data(info.filename):
                    continue
                target = os.path.join(dest, os.path.basename(info.filename))
                with z.open(info) as src, open(target, 'wb') as out:
                    shutil.copyfileobj(src, out)
                n += 1
    else:
        with tarfile.open(archive) as t:
            for member in t.getmembers():
                if not member.isfile() or not is_data(member.name):
                    continue
                src = t.extractfile(member)
                if src is None:
                    continue
                target = os.path.join(dest, os.path.basename(member.name))
                with src, open(target, 'wb') as out:
                    shutil.copyfileobj(src, out)
                n += 1
    print(f'解出 {n} 个文件到 {dest}', flush=True)
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--archive', required=True, help='本地压缩包的路径')
    ap.add_argument('--kind', required=True, choices=sorted(DEFAULT_DIRS),
                    help='哪一套语料')
    ap.add_argument('--dir', default=None, help='落到哪里（默认按 --kind 定）')
    ap.add_argument('--noisy', action='store_true',
                    help='另解一份到 <kind>-noise（加噪副本用的目录）')
    a = ap.parse_args()

    if not os.path.isfile(a.archive):
        print(f'找不到 {a.archive}', flush=True)
        return 1
    base = a.dir or DEFAULT_DIRS[a.kind]
    extract(a.archive, base)
    if a.noisy:
        extract(a.archive, base + '-noise')
    print('好了', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())

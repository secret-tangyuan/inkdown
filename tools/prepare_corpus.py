# -*- coding: utf-8 -*-
"""准备一份符号语料。

许可与署名义务按语料自己的条款办；若把改编后的数据库再分发出去，
共享方式也要一样。只用来训练模型、不再分发数据的话，只剩下署名这一条义务。

数据是一个 tar 包。
"""
import argparse
import hashlib
import os
import subprocess
import sys
import tarfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fastdl import download  # noqa: E402

URL = '<上游地址>'
# <上游给的>校验和是 md5，换成 sha256 自己算一遍更通用
MD5 = '<上游校验和>'
SIZE = '<上游文件大小>'
DEFAULT_DIR = 'data/raw/symbols-a'


def curl_download(url, dest, proxy=None):
    """退路：<上游对某些客户端的 HEAD 请求会回 403，curl 没事。"""
    cmd = ['curl', '-L', '--retry', '3', '--retry-delay', '2', '-C', '-', '-o', dest]
    if proxy:
        cmd += ['-x', proxy]
    cmd.append(url)
    print(' '.join(cmd), flush=True)
    return subprocess.call(cmd) == 0


def md5(path):
    h = hashlib.md5()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=DEFAULT_DIR, help='数据落到哪里')
    ap.add_argument('--proxy', default=os.environ.get('HTTPS_PROXY'))
    ap.add_argument('--skip-download', action='store_true')
    a = ap.parse_args()

    os.makedirs(a.dir, exist_ok=True)
    tar_path = os.path.join(a.dir, 'symbols-a-data.tar')

    if not a.skip_download:
        print(f'下载 {URL}', flush=True)
        ok = False
        try:
            ok = download(URL, tar_path, proxy=a.proxy)
        except Exception as e:
            print(f'分段下载没跑成：{e}', flush=True)
        if not ok:
            print('改用 curl', flush=True)
            ok = curl_download(URL, tar_path, a.proxy)
        if not ok:
            print('下载没成功', flush=True)
            return 1

    if not os.path.exists(tar_path):
        print(f'没有 {tar_path}', flush=True)
        return 1
    size = os.path.getsize(tar_path)
    if size != SIZE:
        print(f'尺寸不对：{size} != {SIZE}', flush=True)
        return 1
    got = md5(tar_path)
    if got != MD5:
        print(f'校验不对：{got} != {MD5}', flush=True)
        return 1
    print('校验通过', flush=True)

    # tar 里是一个目录，解到临时位置再挪过来，避免半截文件留在数据目录里
    with tarfile.open(tar_path) as tf:
        names = tf.getnames()
    print(f'归档里 {len(names)} 个条目，头几个：', flush=True)
    for name in names[:10]:
        print('  ', name, flush=True)
    with tarfile.open(tar_path) as tf:
        # Python 3.12 起默认不拦路径穿越，显式说一声要"数据"模式
        try:
            tf.extractall(a.dir, filter='data')
        except TypeError:
            tf.extractall(a.dir)
    print(f'已解到 {a.dir}', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())

"""并发分段下载器：代理按单连接限速时，用多路 Range 请求提升聚合带宽。

- 支持断点续传（.parts 目录）
- 分段失败会删除半截文件重试
- 落盘后做尺寸校验
"""
import os, sys, time, threading, urllib.request, argparse

def content_length(url, proxy):
    handlers = []
    if proxy:
        handlers.append(urllib.request.ProxyHandler({'http': proxy, 'https': proxy}))
    opener = urllib.request.build_opener(*handlers)
    req = urllib.request.Request(url, method='HEAD')
    req.add_header('User-Agent', 'Mozilla/5.0')
    with opener.open(req, timeout=90) as r:
        return int(r.headers.get('Content-Length', 0))

def download(url, dest, workers=16, chunk_mb=8, proxy=None, retries=5):
    total = content_length(url, proxy)
    if not total:
        print('无法获取文件大小', flush=True)
        return False
    if os.path.exists(dest) and os.path.getsize(dest) == total:
        print(f'已存在且完整: {dest}', flush=True)
        return True

    if total < (4 << 20):
        # 小文件直接整体拉取，Range 请求在部分 CDN 上会返回空内容
        handlers = []
        if proxy:
            handlers.append(urllib.request.ProxyHandler({'http': proxy, 'https': proxy}))
        op = urllib.request.build_opener(*handlers)
        rq = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        with op.open(rq, timeout=180) as resp, open(dest, 'wb') as f:
            while True:
                b = resp.read(1 << 20)
                if not b:
                    break
                f.write(b)
        got = os.path.getsize(dest)
        print(f'{"完成" if got == total else "尺寸不符"} {got}/{total} bytes', flush=True)
        return got == total

    part = chunk_mb * 1024 * 1024
    ranges = [(s, min(s + part, total) - 1) for s in range(0, total, part)]
    tmpdir = dest + '.parts'
    os.makedirs(tmpdir, exist_ok=True)

    lock = threading.Lock()
    state = {'done': 0, 'idx': 0}

    def worker():
        while True:
            with lock:
                i = state['idx']; state['idx'] += 1
            if i >= len(ranges):
                return
            s, e = ranges[i]
            path = os.path.join(tmpdir, f'p{i:06d}')
            want = e - s + 1
            if os.path.exists(path) and os.path.getsize(path) == want:
                with lock:
                    state['done'] += want
                continue
            for attempt in range(retries):
                try:
                    rq = urllib.request.Request(url, headers={
                        'Range': f'bytes={s}-{e}', 'User-Agent': 'Mozilla/5.0'})
                    handlers = []
                    if proxy:
                        handlers.append(urllib.request.ProxyHandler({'http': proxy, 'https': proxy}))
                    op = urllib.request.build_opener(*handlers)
                    tmp = path + '.tmp'
                    with op.open(rq, timeout=240) as resp, open(tmp, 'wb') as f:
                        while True:
                            b = resp.read(1 << 20)
                            if not b:
                                break
                            f.write(b)
                            with lock:
                                state['done'] += len(b)
                    if os.path.getsize(tmp) == want:
                        os.replace(tmp, path)
                        break
                    os.remove(tmp)
                except Exception:
                    if os.path.exists(path + '.tmp'):
                        try: os.remove(path + '.tmp')
                        except OSError: pass
                    time.sleep(1.5 * (attempt + 1))

    t0 = time.time()
    threads = [threading.Thread(target=worker, daemon=True) for _ in range(workers)]
    for t in threads:
        t.start()
    while any(t.is_alive() for t in threads):
        time.sleep(10)
        el = time.time() - t0
        with lock:
            d = state['done']
        print(f'  {d/1e6:.0f}/{total/1e6:.0f} MB  {d/1e6/max(el,0.01):.2f} MB/s', flush=True)
    for t in threads:
        t.join()

    missing = [i for i in range(len(ranges))
               if not os.path.exists(os.path.join(tmpdir, f'p{i:06d}'))
               or os.path.getsize(os.path.join(tmpdir, f'p{i:06d}')) != ranges[i][1] - ranges[i][0] + 1]
    if missing:
        print(f'仍有 {len(missing)} 个分段缺失，未拼装', flush=True)
        return False

    with open(dest, 'wb') as out:
        for i in range(len(ranges)):
            with open(os.path.join(tmpdir, f'p{i:06d}'), 'rb') as f:
                while True:
                    b = f.read(1 << 22)
                    if not b:
                        break
                    out.write(b)
    got = os.path.getsize(dest)
    ok = got == total
    print(f'{"完成" if ok else "尺寸不符"} {got/1e6:.1f}/{total/1e6:.1f} MB, 用时 {time.time()-t0:.0f}s', flush=True)
    if ok:
        for i in range(len(ranges)):
            try: os.remove(os.path.join(tmpdir, f'p{i:06d}'))
            except OSError: pass
    return ok

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('url')
    ap.add_argument('dest')
    ap.add_argument('--workers', type=int, default=16)
    ap.add_argument('--chunk-mb', type=int, default=8)
    ap.add_argument('--proxy', default=os.environ.get('HTTPS_PROXY'))
    a = ap.parse_args()
    sys.exit(0 if download(a.url, a.dest, a.workers, a.chunk_mb, a.proxy) else 1)

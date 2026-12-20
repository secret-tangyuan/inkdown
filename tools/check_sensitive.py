# -*- coding: utf-8 -*-
"""检查将要提交进去的内容里有没有敏感信息。

仓库要公开。公开之前自己先查一遍 ——
CI 里那道关只能拦住推送，本地的这道能当场拦住。

查什么：
  - 密钥与令牌：私钥块、各家服务的令牌格式
  - 写死的口令：password / token / secret 之类后面跟着一个像样的字面量
  - 不该被跟踪的文件：安卓签名用的密钥、口令文件、.env
  - 大文件：模型权重误提交（几百兆进了历史就删不掉了）
  - 本机代理地址：仓库里写死了代理，CI runner 上没有那个代理，依赖一个都下不来

用法：
    python tools/check_sensitive.py            # 查暂存区（提交前用这个）
    python tools/check_sensitive.py --all      # 查工作区里被跟踪的所有文件
    python tools/check_sensitive.py --history  # 查全部历史里的每一个 blob
"""

import os
import re
import subprocess
import sys
import threading
from pathlib import Path

# 输出编码：Windows 的默认编码是 cp1252，打印中文会抛 UnicodeEncodeError。
sys.path.insert(0, str(Path(__file__).resolve().parent))
from console import use_utf8  # noqa: E402

use_utf8()

# （正则, 说明）。按这一行的说明报告给人看。
PATTERNS = [
    (r'-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----', '私钥'),
    # 拼成两段：这一行本身不含完整的密钥块字面量，免得脚本自己命中自己
    (r'-----BEGIN ENCRYPTED ' + r'PRIVATE KEY-----', '加密私钥'),
    (r'\bsk-[A-Za-z0-9]{20,}\b', 'OpenAI 风格的令牌'),
    (r'\bsk-ant-[A-Za-z0-9_\-]{20,}\b', 'Anthropic API 密钥'),
    (r'\bnpm_[A-Za-z0-9]{36}\b', 'npm 令牌'),
    (r'\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b', 'Stripe 密钥'),
    (r'\bghp_[A-Za-z0-9]{30,}\b', 'GitHub 令牌'),
    (r'\bgithub_pat_[A-Za-z0-9_]{30,}\b', 'GitHub 令牌'),
    (r'\bAKIA[0-9A-Z]{16}\b', 'AWS 访问密钥'),
    (r'\bhf_[A-Za-z0-9]{30,}\b', 'HuggingFace 令牌'),
    (r'\bxox[baprs]-[A-Za-z0-9-]{20,}\b', 'Slack 令牌'),
    (r'\bAIza[0-9A-Za-z_-]{30,}\b', 'Google API 密钥'),
    (r'\bglpat-[A-Za-z0-9_-]{20,}\b', 'GitLab 令牌'),
    (r'\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b', 'JWT'),
    # 带口令的数据库连接串：口令在 user:pass@host 这一段里
    (r'\b(?:postgres|mysql|mongodb(?:\+srv)?|redis|amqp)://[^\s:/@]+:[^\s/@]+@',
     '带口令的数据库连接串'),
    # 本机代理：写死了地址，别的机器上没有这个代理
    (r'\b(?:127\.0\.0\.1|localhost):(?:7890|7897|1080|10809|1081|20171)\b', '本机代理地址'),
]

# 每条模式的"提示词"：一行里没有这些字样，就不必再跑那条正则。
# 只是提速用的 —— 少跑一次正则，不影响查得全不全。
HINTS = {
    r'-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----': ('PRIVATE KEY',),
    r'-----BEGIN ENCRYPTED ' + r'PRIVATE KEY-----': ('ENCRYPTED PRIVATE KEY',),
    r'\bsk-[A-Za-z0-9]{20,}\b': ('sk-',),
    r'\bsk-ant-[A-Za-z0-9_\-]{20,}\b': ('sk-ant-',),
    r'\bnpm_[A-Za-z0-9]{36}\b': ('npm_',),
    r'\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b': ('live_',),
    r'\bghp_[A-Za-z0-9]{30,}\b': ('ghp_',),
    r'\bgithub_pat_[A-Za-z0-9_]{30,}\b': ('github_pat_',),
    r'\bAKIA[0-9A-Z]{16}\b': ('akia',),
    r'\bhf_[A-Za-z0-9]{30,}\b': ('hf_',),
    r'\bxox[baprs]-[A-Za-z0-9-]{20,}\b': ('xox',),
    r'\bAIza[0-9A-Za-z_-]{30,}\b': ('aiza',),
    r'\bglpat-[A-Za-z0-9_-]{20,}\b': ('glpat-',),
    r'\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b': ('eyj',),
    r'\b(?:postgres|mysql|mongodb(?:\+srv)?|redis|amqp)://[^\s:/@]+:[^\s/@]+@': ('://',),
    r'\b(?:127\.0\.0\.1|localhost):(?:7890|7897|1080|10809|1081|20171)\b': ('127.0.0.1', 'localhost'),
}

# 大小写不敏感的：口令那类
CASE_PATTERNS = [
    (r'\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?key|client[_-]?secret|token)'
     r'\s*[:=]\s*["\'][^"\'\n]{8,}["\']', '写死的口令'),
]

# 这些是占位符，不是真口令
PLACEHOLDERS = (
    '${{', '${', 'process.env', 'os.environ', 'changeme', 'change_me',
    'your_', 'your-', 'example', 'placeholder', 'dummy', 'redacted',
    'xxxx', '***', 'todo', 'fixme', 'replace', '<', 'null', 'none',
)

# 不该被跟踪的文件
FORBIDDEN_NAMES = [
    (r'\.jks$', '安卓签名密钥'),
    (r'\.keystore$', '安卓签名密钥'),
    (r'\.p12$', '签名证书'),
    (r'\.pfx$', '签名证书'),
    (r'\.pem$', '证书或私钥'),
    (r'\.key$', '私钥'),
    (r'(^|/)keystore\.properties$', '安卓签名口令'),
    (r'(^|/)\.env(\..*)?$', '环境变量文件'),
    (r'(^|/)id_rsa', 'SSH 私钥'),
    # 权重与模型：随包发布的那份在 release 上，不在仓库里
    (r'\.(gguf|onnx|safetensors|ckpt)$', '模型权重'),
    (r'\.pt$', '模型权重'),
]

# 大于这个大小的文件不进仓库（几百兆的东西进了历史就删不掉了）
MAX_SIZE = 10 * 1024 * 1024

# 例外：onnxruntime 的运行库跟着应用走，故意进仓库
SIZE_EXEMPT = ('packages/recognizer/assets/ort/',)


def git(args):
    """跑 git，拿 stdout。"""
    out = subprocess.run(['git'] + args, capture_output=True)
    return out.stdout.decode('utf-8', errors='replace')


def files_staged():
    """暂存区里将被提交的文件。"""
    text = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
    return [p for p in text.split('\n') if p.strip()]


def files_tracked():
    """工作区里被跟踪的所有文件。"""
    text = git(['ls-files'])
    return [p for p in text.split('\n') if p.strip()]


def grep(pattern, staged, ignore_case=False):
    """在暂存区（或工作区）里找匹配的行。

    git grep 一次就跑完一个模式，比自己遍历文件快得多。
    """
    args = ['grep', '-n', '-I', '-E']
    if staged:
        args.append('--cached')
    if ignore_case:
        args.append('-i')
    args += ['-e', pattern]
    out = subprocess.run(['git'] + args, capture_output=True)
    return out.stdout.decode('utf-8', errors='replace')


def is_placeholder(line):
    """命中里是不是占位符。"""
    low = line.lower()
    return any(p.lower() in low for p in PLACEHOLDERS)


# ---------------------------------------------------------------- 全部历史

def history_blobs():
    """全部历史里出现过的每一个 blob：sha -> 路径。

    `git rev-list --all --objects` 把所有引用可达的对象连同路径列出来，
    同一个 blob 会重复出现，这里按 sha 去重，路径取第一次见到的那个。
    """
    text = git(['rev-list', '--all', '--objects'])
    candidates = {}
    for line in text.split('\n'):
        if not line.strip():
            continue
        parts = line.split(' ', 1)
        sha = parts[0].strip()
        path = parts[1].strip() if len(parts) > 1 else ''
        if sha and path:
            candidates.setdefault(sha, path)
    if not candidates:
        return {}
    # 树与提交不需要查内容，只要 blob
    shas = list(candidates.keys())
    types = {}
    for i in range(0, len(shas), 500):
        chunk = shas[i:i + 500]
        proc = subprocess.run(['git', 'cat-file', '--batch-check'],
                              input=('\n'.join(chunk) + '\n').encode('ascii'),
                              capture_output=True)
        for line in proc.stdout.decode('utf-8', errors='replace').split('\n'):
            parts = line.split()
            if len(parts) >= 2:
                types[parts[0]] = parts[1]
    return {sha: path for sha, path in candidates.items() if types.get(sha) == 'blob'}


def blob_contents(shas):
    """用 `git cat-file --batch` 依次读出每个 blob 的内容。

    一次把全部 sha 喂进去，输出按序回来：
    "<sha> <类型> <字节数>" 一行头，接着是那么多字节的内容，再一个换行。
    """
    if not shas:
        return
    proc = subprocess.Popen(['git', 'cat-file', '--batch'],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL)

    def feed():
        try:
            for sha in shas:
                proc.stdin.write((sha + '\n').encode('ascii'))
            proc.stdin.close()
        except (BrokenPipeError, OSError):
            pass

    # 喂输入与读输出得同时进行，否则管道写满了就死锁
    threading.Thread(target=feed, daemon=True).start()
    try:
        while True:
            header = proc.stdout.readline()
            if not header:
                break
            parts = header.decode('utf-8', errors='replace').split()
            if len(parts) < 3:
                if len(parts) >= 2 and parts[1] in ('missing', 'ambiguous'):
                    continue  # 这个对象不在库里，跳过
                break
            sha, otype, size = parts[0], parts[1], int(parts[2])
            data = proc.stdout.read(size)
            proc.stdout.read(1)  # 内容后面的那个换行
            if otype != 'blob':
                continue
            yield sha, size, data.decode('utf-8', errors='replace')
    finally:
        try:
            proc.stdout.close()
        except OSError:
            pass
        proc.wait()


def commits_for_blob(sha):
    """把这个 blob 带进来的提交（取最早的那个）。

    `git log --find-object` 找出这个对象出现过的提交，按时间从新到旧排；
    最早的那个就是它被加进来的那次 —— 后来删掉了也还在那儿。
    """
    text = git(['log', '--all', '--format=%H', '--find-object=' + sha])
    found = [line.strip() for line in text.split('\n') if line.strip()]
    return found[-1] if found else ''


def scan_history():
    """查全部历史里的每一个 blob。返回问题列表。"""
    blobs = history_blobs()
    problems = []
    # 先记下哪些 sha 命中了，最后再去找提交 —— 命中通常没有，一个一个查不慢
    hits = []

    for sha, size, text in blob_contents(list(blobs.keys())):
        path = blobs[sha]

        # 1. 文件名不该进仓库的
        for pattern, why in FORBIDDEN_NAMES:
            if re.search(pattern, path, re.IGNORECASE):
                problems.append(('%s：不该进仓库的文件（%s）' % (path, why), '', ''))
                break

        # 2. 大文件
        if size > MAX_SIZE and not path.startswith(SIZE_EXEMPT):
            problems.append(('%s：文件太大（%.1f MB），模型权重之类的东西不进历史'
                             % (path, size / 1024 / 1024), '', ''))

        # 3. 内容里的密钥与令牌
        for lineno, line in enumerate(text.split('\n'), 1):
            if not line.strip():
                continue
            low = line.lower()
            for pattern, why in PATTERNS:
                hints = HINTS.get(pattern)
                if hints and not any(h.lower() in low for h in hints):
                    continue
                if re.search(pattern, line):
                    hits.append((sha, path, lineno, why, line.strip()[:160]))

            # 4. 写死的口令
            for pattern, why in CASE_PATTERNS:
                if not re.search(pattern, line, re.IGNORECASE):
                    continue
                if is_placeholder(line):
                    continue
                hits.append((sha, path, lineno, why, line.strip()[:160]))

    for sha, path, lineno, why, line in hits:
        problems.append((why, '%s:%s:%d' % (commits_for_blob(sha), path, lineno), line))

    return problems, len(blobs)


def main():
    if '--history' in sys.argv[1:]:
        return main_history()
    staged = '--all' not in sys.argv[1:]
    paths = files_staged() if staged else files_tracked()

    problems = []

    # 1. 文件名不该被跟踪的
    for path in paths:
        for pattern, why in FORBIDDEN_NAMES:
            if re.search(pattern, path, re.IGNORECASE):
                problems.append(('%s：不该进仓库的文件（%s）' % (path, why), ''))
                break

    # 2. 大文件
    for path in paths:
        if staged:
            size_text = git(['cat-file', '-s', ':' + path]).strip()
            if not size_text.isdigit():
                continue
            size = int(size_text)
        else:
            try:
                size = os.path.getsize(path)
            except OSError:
                continue
        if size > MAX_SIZE and not path.startswith(SIZE_EXEMPT):
            problems.append(('%s：文件太大（%.1f MB），模型权重之类的东西不进仓库'
                             % (path, size / 1024 / 1024), ''))

    # 3. 内容里的密钥与令牌
    for pattern, why in PATTERNS:
        for line in grep(pattern, staged).split('\n'):
            if not line.strip():
                continue
            problems.append((why, line.strip()[:160]))

    # 4. 写死的口令
    for pattern, why in CASE_PATTERNS:
        for line in grep(pattern, staged, ignore_case=True).split('\n'):
            if not line.strip():
                continue
            if is_placeholder(line):
                continue
            problems.append((why, line.strip()[:160]))

    if not problems:
        where = '暂存区' if staged else '工作区'
        print('%s里没有敏感信息（查了 %d 个文件）。' % (where, len(paths)))
        return 0

    print('有 %d 处敏感信息：' % len(problems))
    for why, line in problems:
        if line:
            print('  [%s] %s' % (why, line))
        else:
            print('  [%s]' % why)
    print('把这些去掉再提交 —— 已经进过历史的东西，删文件也删不掉，'
          '只能重写历史。')
    return 1


def main_history():
    """--history：查全部历史里的每一个 blob。"""
    problems, count = scan_history()
    if not problems:
        print('全部历史里没有敏感信息（查了 %d 个 blob）。' % count)
        return 0

    print('全部历史里有 %d 处敏感信息：' % len(problems))
    for why, where, line in problems:
        if where and line:
            print('  [%s] %s  %s' % (why, where, line))
        elif where:
            print('  [%s] %s' % (why, where))
        else:
            print('  [%s]' % why)
    print('这些已经进过历史了 —— 删文件也删不掉，只能重写历史。')
    return 1


if __name__ == '__main__':
    sys.exit(main())

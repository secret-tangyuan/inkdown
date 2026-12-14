# -*- coding: utf-8 -*-
"""检查提交记录里有没有 AI 工具的署名。

仓库里的代码、文档与界面都是自己写的，提交记录里不该出现任何 AI 工具的署名：
不写 "Generated with ..."，不加 Co-Authored-By 尾注，作者名与邮箱也不该是工具的。
一旦有过，以后翻历史就能翻出来，所以要么当场拦住，要么事后重写历史。

查的范围：
  - 提交信息正文与尾注
  - 作者与提交者的名字、邮箱

用法：
    python tools/check_attribution.py                 # 查全部历史
    python tools/check_attribution.py v0.1.0..HEAD    # 只查一段范围
    python tools/check_attribution.py --staged [提交信息文件]   # 查这一次提交
"""

import re
import subprocess
import sys

# 出现这些词的提交都不允许
FORBIDDEN = [
    'anthropic',
    'claude',
    'openai',
    'chatgpt',
    'copilot',
    'gemini',
    'codex',
    'generated with',
    'co-authored-by',
    'co-authored by',
    '🤖',
]

# %B 是提交信息正文（可能有多行），用 NUL 分隔每一段
FORMAT = '%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x00'


def git_log(rev):
    """取提交记录。rev 为空表示全部历史。"""
    args = ['git', 'log', '--format=' + FORMAT]
    if rev:
        args.append(rev)
    else:
        args.append('--all')
    out = subprocess.run(args, capture_output=True)
    return out.stdout.decode('utf-8', errors='replace')


def check(text):
    """返回文本里命中的那些禁用词。"""
    low = text.lower()
    hits = []
    for word in FORBIDDEN:
        if word.lower() in low:
            hits.append(word)
    return hits


def git_var(name):
    """取一个 git 变量（作者、提交者）。"""
    out = subprocess.run(['git', 'var', name], capture_output=True)
    return out.stdout.decode('utf-8', errors='replace').strip()


def check_staged(message_file):
    """查这一次提交：提交信息 + 作者与提交者。

    提交前用这个 —— 进了历史的就难改了。
    """
    bad = []
    try:
        with open(message_file, encoding='utf-8', errors='replace') as fh:
            message = fh.read()
    except OSError:
        message = ''
    hits = check(message)
    if hits:
        bad.append(('提交信息里有 ' + '、'.join(hits), message.strip().split('\n')[0][:60]))
    for var in ('GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'):
        ident = git_var(var)
        hits = check(ident)
        if hits:
            bad.append(('%s 里有 %s' % (var, '、'.join(hits)), ident))

    if not bad:
        print('这一次的提交信息与署名没问题。')
        return 0

    print('这一次的提交有 %d 处 AI 工具的署名：' % len(bad))
    for why, subject in bad:
        print('  %s（%s）' % (why, subject))
    print('改掉再提交：提交信息里不写 "Generated with ..."，'
          '不加 Co-Authored-By 尾注，作者名与邮箱也不该是工具的。')
    return 1


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
    if len(sys.argv) > 1 and sys.argv[1] == '--staged':
        message_file = sys.argv[2] if len(sys.argv) > 2 else '.git/COMMIT_EDITMSG'
        return check_staged(message_file)
    rev = sys.argv[1] if len(sys.argv) > 1 else ''
    raw = git_log(rev)
    fields = raw.split('\0')
    bad = []
    # 每条记录 6 个字段，最后一个字段后面跟着一个空的 NUL
    for i in range(0, len(fields) - 5, 6):
        sha, an, ae, cn, ce, body = fields[i:i + 6]
        if not sha:
            continue
        where = []
        if an.strip() or ae.strip():
            where.append('作者 %s <%s>' % (an.strip(), ae.strip()))
        if cn.strip() and (cn != an or ce != ae):
            where.append('提交者 %s <%s>' % (cn.strip(), ce.strip()))
        body_hits = check(body)
        meta_hits = check(' '.join(where))
        if body_hits or meta_hits:
            bad.append((sha, body_hits, meta_hits, body.strip().split('\n')[0][:60]))

    if not bad:
        print('提交记录里没有 AI 工具的署名。')
        return 0

    print('有 %d 条提交记录带着 AI 工具的署名：' % len(bad))
    for sha, body_hits, meta_hits, subject in bad:
        why = []
        if body_hits:
            why.append('提交信息里有 ' + '、'.join(body_hits))
        if meta_hits:
            why.append('署名里有 ' + '、'.join(meta_hits))
        print('  %s  %s' % (sha[:10], subject))
        for item in why:
            print('      ' + item)
    print('改掉提交信息（git commit --amend）或者重写历史，别让它们留在记录里。')
    return 1


if __name__ == '__main__':
    sys.exit(main())

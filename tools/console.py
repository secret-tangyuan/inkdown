"""让脚本在任何平台上都能打印中文。

Windows 的默认输出编码是 cp1252（Python 3.12 的 runner 上也是），
print 一个中文就会抛 UnicodeEncodeError —— 构建因此中断。
中文 Windows 的默认编码是 UTF-8，所以本机一直没事，CI 上才炸。

用法：
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
    from console import use_utf8

    use_utf8()

放在 print 之前调用。已经在 UTF-8 环境下时什么也不做。
"""

from __future__ import annotations

import sys


def use_utf8() -> None:
    """把标准输出与标准错误切成 UTF-8，输出不了的字符用替代符。"""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is None:
            continue
        try:
            reconfigure(encoding="utf-8", errors="replace")
        except (OSError, ValueError):
            # 已经关了或者不是可重配的流 —— 无所谓
            pass

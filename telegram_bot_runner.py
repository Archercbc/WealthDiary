"""
本地常駐：Telegram Long Polling 指令機器人。

用法：python telegram_bot_runner.py
（等同 python main.py --bot）
"""
from __future__ import annotations

from main import main

if __name__ == "__main__":
    raise SystemExit(main(["--bot"]))

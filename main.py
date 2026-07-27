from __future__ import annotations

import argparse
import logging
from typing import Optional

from core.pipeline import run_pipeline
from core.settings import load_config

_EPILOG = """
流程說明 ───────────────────────────────────────────────────
【每日標準使用】
  python main.py --once
  → 爬取 ETF 持股 → 推播異動 → 技術篩選 → 深度 AI → 持倉/關注快照

【長期排程（平日收盤後自動執行）】
  python main.py --schedule

【Telegram 指令機器人（常駐背景）】
  python main.py --bot
    /etf          查詢 ETF 最新持股清單
    /etf_delta    查詢今日持股異動
    /scan         執行掃描並顯示 Top N
    /analyze 代號  分析單一股票
    /my_stock 代號 持倉量化快照
────────────────────────────────────────────────────────────
"""


def _setup_logging(level: str) -> None:
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )


def main(argv: Optional[list] = None) -> int:
    parser = argparse.ArgumentParser(
        description="TrendMaster AI 台股偵測（ETF 經理人驅動版）",
        epilog=_EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--once",
        action="store_true",
        help="單次跑完整流程（ETF 持股更新 → 掃描 → AI → 快照）",
    )
    group.add_argument("--schedule", action="store_true", help="進入每日排程（阻塞）")
    group.add_argument(
        "--bot",
        action="store_true",
        help="啟動 Telegram 指令機器人（長輪詢，阻塞）",
    )

    args = parser.parse_args(argv)
    cfg = load_config()
    _setup_logging(cfg.log_level)

    mode = cfg.mode
    if args.once:
        mode = "once"
    if args.schedule:
        mode = "schedule"

    if args.bot:
        from integration.notify import run_bot_polling
        run_bot_polling(cfg)
        return 0

    if mode == "schedule":
        from layer.l5_runtime import start_scheduler
        start_scheduler(cfg, lambda: run_pipeline(cfg))
    else:
        run_pipeline(cfg)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

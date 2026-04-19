from __future__ import annotations

import argparse
import logging
from typing import Optional

from core.pipeline import run_pipeline
from core.settings import load_config


def _setup_logging(level: str) -> None:
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )


def main(argv: Optional[list] = None) -> int:
    parser = argparse.ArgumentParser(description="TrendMaster AI 台股偵測")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--once", action="store_true", help="單次執行後結束")
    group.add_argument("--schedule", action="store_true", help="進入每日排程（阻塞）")
    group.add_argument(
        "--bot",
        action="store_true",
        help="啟動 Telegram 指令機器人（長輪詢，阻塞）",
    )
    group.add_argument(
        "--backfill-returns",
        action="store_true",
        help="回填 scan_history 的 T+5／T+20 報酬（需 MySQL），完成後結束",
    )
    group.add_argument(
        "--backfill-signals",
        action="store_true",
        help="以歷史 K 線模擬過去 N 日信號寫入 scan_history（source=backfill，需 MySQL）",
    )
    group.add_argument(
        "--run-ic-calibration",
        action="store_true",
        help="由 scan_history 計算 Rank IC 並更新 output/ic_weights.json（需已回填報酬）",
    )
    parser.add_argument(
        "--backfill-limit",
        type=int,
        default=200,
        help="與 --backfill-returns 併用：每次最多處理筆數（預設 200）",
    )
    parser.add_argument(
        "--lookback",
        type=int,
        default=90,
        help="與 --backfill-signals 併用：回溯交易日約略天數（預設 90）",
    )
    args = parser.parse_args(argv)

    cfg = load_config()
    _setup_logging(cfg.log_level)

    if args.backfill_returns:
        from layer.l4_history import backfill_pending_returns

        backfill_pending_returns(cfg, limit=max(1, args.backfill_limit))
        return 0

    if args.backfill_signals:
        from layer.l4_history import backfill_historical_signals
        from layer.l3_signals import build_sector_pool

        n = backfill_historical_signals(
            cfg,
            build_sector_pool(cfg),
            lookback_days=max(10, args.lookback),
        )
        logging.getLogger(__name__).info("backfill_signals 結束，新寫入 %d 筆", n)
        return 0

    if args.run_ic_calibration:
        from layer.l4_history import run_ic_calibration

        run_ic_calibration(cfg, min_samples=200)
        return 0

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

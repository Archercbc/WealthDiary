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
    args = parser.parse_args(argv)

    cfg = load_config()
    _setup_logging(cfg.log_level)

    mode = cfg.mode
    if args.once:
        mode = "once"
    if args.schedule:
        mode = "schedule"

    if mode == "schedule":
        from layer.schedule_layer import start_scheduler
        start_scheduler(cfg, lambda: run_pipeline(cfg))
    else:
        run_pipeline(cfg)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

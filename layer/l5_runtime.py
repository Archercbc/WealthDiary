"""
L5 排程與輸出：APScheduler、分析 JSONL、Telegram 委派。
（原 schedule_layer、persistence_layer）
"""
from __future__ import annotations

import json
import logging
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Optional

from apscheduler.schedulers.blocking import BlockingScheduler
from apscheduler.triggers.cron import CronTrigger
from zoneinfo import ZoneInfo

from config import Config
from integration.notify import send as tg_send

logger = logging.getLogger(__name__)


def start_scheduler(cfg: Config, job: Callable[[], None]) -> None:
    tz = ZoneInfo("Asia/Taipei")
    sched = BlockingScheduler(timezone=tz)
    trigger = CronTrigger(
        day_of_week=cfg.schedule_days_of_week,
        hour=cfg.schedule_hour,
        minute=cfg.schedule_minute,
        timezone=tz,
    )
    sched.add_job(job, trigger, id="daily_pipeline", replace_existing=True)
    logger.info(
        "排程已啟動：每週 %s %02d:%02d (%s)",
        cfg.schedule_days_of_week,
        cfg.schedule_hour,
        cfg.schedule_minute,
        tz.key,
    )
    sched.start()


def emit_console(q: Any, analysis: Optional[str]) -> None:
    print(
        f"[{q.ticker}] {q.name} | 價格={q.price:.2f} RSI={q.rsi:.1f} "
        f"分數={q.score:.1f} | 停損={q.stop_loss:.2f} 目標={q.target_price:.2f} "
        f"量比={q.vol_ratio:.2f}x | {q.status_text}"
    )
    if analysis:
        print(f"  AI >> {analysis}\n")


def _quant_to_dict(q: Any) -> Dict[str, Any]:
    d = asdict(q)
    d["signals"] = list(q.signals)
    return d


def _append_analysis_json(
    cfg: Config,
    q: Any,
    analysis: Optional[str],
    meta: Dict[str, Any],
) -> None:
    root = Path(cfg.analysis_output_dir)
    try:
        root.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        logger.warning("無法建立分析輸出目錄 %s：%s", root, e)
        return

    path = root / "analysis_log.jsonl"
    record = {
        "saved_at": datetime.now(timezone.utc).isoformat(),
        "quant": _quant_to_dict(q),
        "analysis": analysis,
        "meta": meta,
    }
    line = json.dumps(record, ensure_ascii=False, default=str) + "\n"
    try:
        with path.open("a", encoding="utf-8") as f:
            f.write(line)
        logger.debug("已寫入分析紀錄：%s", path)
    except OSError as e:
        logger.error("寫入 JSON 紀錄失敗（%s）：%s", q.ticker, e)


def publish(
    cfg: Config,
    q: Any,
    analysis: Optional[str],
    meta: Dict[str, Any],
    *,
    send_telegram: bool = True,
    trader_snapshot: Optional[Dict[str, Any]] = None,
    recommend_rank: Optional[int] = None,
) -> None:
    emit_console(q, analysis)
    if analysis:
        _append_analysis_json(cfg, q, analysis, meta)
    if send_telegram:
        tg_send(
            cfg,
            q,
            analysis,
            meta=meta,
            trader_snapshot=trader_snapshot,
            recommend_rank=recommend_rank,
        )

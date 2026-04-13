"""
任務控制與排程層：以台灣時區觸發每日工作（可改為其他觸發條件）。
"""

from __future__ import annotations

import logging
from typing import Callable

from apscheduler.schedulers.blocking import BlockingScheduler
from apscheduler.triggers.cron import CronTrigger
from zoneinfo import ZoneInfo

from config import Config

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

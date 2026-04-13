from __future__ import annotations

import os
from typing import Optional, Tuple

from dotenv import load_dotenv

from config import Config
from data_layer import normalize_tw_stock_code

load_dotenv()   # 讀取專案根目錄的 .env（找不到時靜默略過）


def _str(key: str, default: str) -> str:
    v = os.getenv(key)
    return v.strip() if v and v.strip() else default


def _int(key: str, default: int) -> int:
    raw = os.getenv(key)
    if not raw or not raw.strip():
        return default
    try:
        return int(raw.strip())
    except ValueError:
        return default


def _float(key: str, default: float) -> float:
    raw = os.getenv(key)
    if not raw or not raw.strip():
        return default
    try:
        return float(raw.strip())
    except ValueError:
        return default


def _opt(key: str) -> Optional[str]:
    return os.getenv(key) or None


def _ticker_list(key: str, default: Tuple[str, ...]) -> Tuple[str, ...]:
    raw = os.getenv(key)
    if not raw or not raw.strip():
        return default
    out: list[str] = []
    for part in raw.split(","):
        code = normalize_tw_stock_code(part)
        if code:
            out.append(code)
    return tuple(out)


def load_config() -> Config:
    return Config(
        mode=_str("RUN_MODE", "once").lower(),
        ollama_host=_str("OLLAMA_HOST", "http://127.0.0.1:11434"),
        ollama_model=_str("OLLAMA_MODEL", "gemma4:26b"),
        score_threshold=_float("SCORE_THRESHOLD", 60.0),
        yfinance_period=_str("YFINANCE_PERIOD", "8mo"),
        schedule_hour=_int("SCHEDULE_HOUR", 14),
        schedule_minute=_int("SCHEDULE_MINUTE", 35),
        schedule_days_of_week=_str("SCHEDULE_DAYS", "mon-fri"),
        finmind_token=_opt("FINMIND_TOKEN"),
        notion_token=_opt("NOTION_TOKEN"),
        notion_database_id=_opt("NOTION_DATABASE_ID"),
        telegram_bot_token=_opt("TELEGRAM_BOT_TOKEN"),
        telegram_chat_id=_opt("TELEGRAM_CHAT_ID"),
        database_url=_opt("DATABASE_URL"),
        log_level=_str("LOG_LEVEL", "INFO"),
        watchlist=_ticker_list("WATCHLIST", ()),
        portfolio=_ticker_list("PORTFOLIO", ()),
    )

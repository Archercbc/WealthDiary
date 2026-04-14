from __future__ import annotations

import os
from typing import Optional, Tuple

from dotenv import load_dotenv

from config import Config
from layer.data_layer import normalize_tw_stock_code

load_dotenv()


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


def _bool(key: str, default: bool) -> bool:
    raw = os.getenv(key)
    if not raw or not raw.strip():
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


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


def _str_list(key: str, default: Tuple[str, ...]) -> Tuple[str, ...]:
    raw = os.getenv(key)
    if not raw or not raw.strip():
        return default
    return tuple(t.strip() for t in raw.split(",") if t.strip())


def load_config() -> Config:
    return Config(
        mode=_str("RUN_MODE", "once").lower(),
        ollama_host=_str("OLLAMA_HOST", "http://127.0.0.1:11434"),
        ollama_model=_str("OLLAMA_MODEL", "gemma4:26b"),
        score_threshold=_float("SCORE_THRESHOLD", 45.0),
        yfinance_period=_str("YFINANCE_PERIOD", "14mo"),
        schedule_hour=_int("SCHEDULE_HOUR", 14),
        schedule_minute=_int("SCHEDULE_MINUTE", 35),
        schedule_days_of_week=_str("SCHEDULE_DAYS", "mon-fri"),
        finmind_token=_opt("FINMIND_TOKEN"),
        # Notion
        notion_token=_opt("NOTION_TOKEN"),
        notion_portfolio_db_id=_opt("NOTION_PORTFOLIO_DB_ID"),
        notion_ticker_prop=_str("NOTION_TICKER_PROP", "代號"),
        notion_portfolio_code_prop=_opt("NOTION_PORTFOLIO_CODE_PROP"),
        notion_portfolio_shares_prop=_str("NOTION_PORTFOLIO_SHARES_PROP", "庫存股數"),
        notion_portfolio_avg_cost_prop=_str("NOTION_PORTFOLIO_AVG_COST_PROP", "平均成本"),
        notion_portfolio_note_prop=_str("NOTION_PORTFOLIO_NOTE_PROP", "備註"),
        # Telegram
        telegram_bot_token=_opt("TELEGRAM_BOT_TOKEN"),
        telegram_chat_id=_opt("TELEGRAM_CHAT_ID"),
        analysis_output_dir=_str("ANALYSIS_OUTPUT_DIR", "output"),
        database_url=_opt("DATABASE_URL"),
        log_level=_str("LOG_LEVEL", "INFO"),
        # 清單 fallback
        watchlist=_ticker_list("WATCHLIST", ()),
        portfolio=_ticker_list("PORTFOLIO", ()),
        # 市場掃描
        market_scan_pool=_ticker_list("MARKET_SCAN", ()),
        scan_top_n=_int("SCAN_TOP_N", 20),
        sector_keywords=_str_list("SECTOR_KEYWORDS", ()),
        # 功能開關
        news_enabled=_bool("NEWS_ENABLED", True),
        chip_data_enabled=_bool("CHIP_DATA_ENABLED", True),
        user_trading_style=_str("USER_TRADING_STYLE", "swing").lower(),
    )

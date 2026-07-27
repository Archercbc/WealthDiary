from __future__ import annotations

import os
from typing import Optional, Tuple

from dotenv import load_dotenv

from config import Config
from layer.l1_data import normalize_tw_stock_code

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
        ai_enabled=_bool("AI_ENABLED", False),
        use_simple_mode=_bool("USE_SIMPLE_MODE", True),
        ollama_host=_str("OLLAMA_HOST", "http://127.0.0.1:11434"),
        ollama_model=_str("OLLAMA_MODEL", "gemma3:12b"),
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
        # ETF 持股爬蟲
        etf_fund_codes=_str_list("ETF_FUND_CODES", ("49YTW",)),
        etf_min_weight_pct=_float("ETF_MIN_WEIGHT_PCT", 0.0),
        etf_delta_notify=_bool("ETF_DELTA_NOTIFY", True),
        # 掃描母體模式
        scan_pool_mode=_str("SCAN_POOL_MODE", "etf_only").lower(),
        market_scan_pool=_ticker_list("MARKET_SCAN", ()),
        scan_top_n=_int("SCAN_TOP_N", 20),
        sector_keywords=_str_list("SECTOR_KEYWORDS", ()),
        # 兩階段掃描
        stage_a_min_score=_float("STAGE_A_MIN_SCORE", 55.0),
        stage_a_min_vol_ratio=_float("STAGE_A_MIN_VOL_RATIO", 1.2),
        ai_max_per_run=_int("AI_MAX_PER_RUN", 5),
        scan_top_ai_min=_int("SCAN_TOP_AI_MIN", 3),
        scan_stage_a_workers=_int("SCAN_STAGE_A_WORKERS", 20),
        scan_stage_b_workers=_int("SCAN_STAGE_B_WORKERS", 10),
        stage_b_ma60_bonus=_float("STAGE_B_MA60_BONUS", 5.0),
        stage_b_ma60_penalty=_float("STAGE_B_MA60_PENALTY", 3.0),
        stage_b_near_52w_ratio=_float("STAGE_B_NEAR_52W_RATIO", 0.95),
        stage_b_near_52w_penalty=_float("STAGE_B_NEAR_52W_PENALTY", 8.0),
        stage_b_pe_high=_float("STAGE_B_PE_HIGH", 60.0),
        stage_b_pe_high_penalty=_float("STAGE_B_PE_HIGH_PENALTY", 5.0),
        stage_b_pe_extreme=_float("STAGE_B_PE_EXTREME", 80.0),
        stage_b_pe_extreme_penalty=_float("STAGE_B_PE_EXTREME_PENALTY", 15.0),
        stage_b_eps_negative_penalty=_float("STAGE_B_EPS_NEGATIVE_PENALTY", 25.0),
        ollama_num_predict=_int("OLLAMA_NUM_PREDICT", 800),
        ollama_temperature=_float("OLLAMA_TEMPERATURE", 0.25),
        ai_cache_enabled=_bool("AI_CACHE_ENABLED", True),
        # 功能開關
        news_enabled=_bool("NEWS_ENABLED", True),
        chip_data_enabled=_bool("CHIP_DATA_ENABLED", True),
        user_trading_style=_str("USER_TRADING_STYLE", "swing"),
        sqlite_quote_cache_enabled=_bool("SQLITE_QUOTE_CACHE_ENABLED", True),
        sqlite_cache_path=_str("SQLITE_CACHE_PATH", "output/quote_cache.sqlite"),
        sqlite_aux_cache_enabled=_bool("SQLITE_AUX_CACHE_ENABLED", True),
        news_cache_ttl_seconds=_int("NEWS_CACHE_TTL_SECONDS", 21600),
        capital_per_trade_pct=_float("CAPITAL_PER_TRADE_PCT", 0.02),
        total_capital=_float("TOTAL_CAPITAL", 0.0),
    )

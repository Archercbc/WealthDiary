from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Tuple


@dataclass(frozen=True)
class Config:
    mode: str
    ai_enabled: bool
    use_simple_mode: bool
    ollama_host: str
    ollama_model: str
    score_threshold: float
    yfinance_period: str
    schedule_hour: int
    schedule_minute: int
    schedule_days_of_week: str
    finmind_token: Optional[str]

    # ── Notion ──────────────────────────────────────────────────────
    notion_token: Optional[str]
    notion_portfolio_db_id: Optional[str]
    notion_ticker_prop: str
    notion_portfolio_code_prop: Optional[str]
    notion_portfolio_shares_prop: str
    notion_portfolio_avg_cost_prop: str
    notion_portfolio_note_prop: str

    # ── Telegram ────────────────────────────────────────────────────
    telegram_bot_token: Optional[str]
    telegram_chat_id: Optional[str]

    analysis_output_dir: str

    # ── 其他 ────────────────────────────────────────────────────────
    database_url: Optional[str]
    log_level: str

    # ── 股票清單（Notion 未設定時的 .env fallback）──────────────────
    watchlist: Tuple[str, ...]
    portfolio: Tuple[str, ...]

    # ── ETF 持股爬蟲 ────────────────────────────────────────────────
    etf_fund_codes: Tuple[str, ...]     # fundCode 清單，如 ("49YTW",)；空=不啟用
    etf_min_weight_pct: float           # 持股權重門檻（%），低於此值不納入掃描
    etf_delta_notify: bool              # 每日推播持股異動至 Telegram

    # ── 掃描母體模式 ─────────────────────────────────────────────────
    scan_pool_mode: str                 # "etf_only" / "etf_mix" / "market"
    market_scan_pool: Tuple[str, ...]   # 手動補充代號（任何模式皆加入）
    scan_top_n: int                     # 兩階段後取前 N 名
    sector_keywords: Tuple[str, ...]    # etf_mix / market 模式才使用

    # ── 兩階段掃描（技術面）─────────────────────────────────────────
    stage_a_min_score: float
    stage_a_min_vol_ratio: float
    ai_max_per_run: int
    scan_top_ai_min: int
    scan_stage_a_workers: int
    scan_stage_b_workers: int
    stage_b_ma60_bonus: float
    stage_b_ma60_penalty: float
    stage_b_near_52w_ratio: float
    stage_b_near_52w_penalty: float
    stage_b_pe_high: float
    stage_b_pe_high_penalty: float
    stage_b_pe_extreme: float
    stage_b_pe_extreme_penalty: float
    stage_b_eps_negative_penalty: float

    # ── Ollama 生成 ─────────────────────────────────────────────────
    ollama_num_predict: int
    ollama_temperature: float
    ai_cache_enabled: bool

    # ── 功能開關 ────────────────────────────────────────────────────
    news_enabled: bool
    chip_data_enabled: bool
    user_trading_style: str

    # ── SQLite 本地快取 ──────────────────────────────────────────────
    sqlite_quote_cache_enabled: bool
    sqlite_cache_path: str
    sqlite_aux_cache_enabled: bool
    news_cache_ttl_seconds: int

    # ── 部位計算 ────────────────────────────────────────────────────
    capital_per_trade_pct: float
    total_capital: float

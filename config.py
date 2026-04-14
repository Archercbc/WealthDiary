from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Tuple


@dataclass(frozen=True)
class Config:
    mode: str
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
    notion_portfolio_db_id: Optional[str]   # 讀：目前持股
    notion_ticker_prop: str                 # 持股代號欄（未設 NOTION_PORTFOLIO_CODE_PROP 時）
    notion_portfolio_code_prop: Optional[str]   # 持股 DB 代號欄；None 則用 notion_ticker_prop
    notion_portfolio_shares_prop: str       # 持股：股數（可為 number 或 formula 數值）
    notion_portfolio_avg_cost_prop: str     # 持股：平均成本
    notion_portfolio_note_prop: str         # 持股：備註

    # ── Telegram ────────────────────────────────────────────────────
    telegram_bot_token: Optional[str]
    telegram_chat_id: Optional[str]

    # AI 分析 JSON 輸出目錄（相對於工作目錄）
    analysis_output_dir: str

    # ── 其他 ────────────────────────────────────────────────────────
    database_url: Optional[str]
    log_level: str

    # ── 股票清單（Notion 未設定時的 .env fallback）──────────────────
    watchlist: Tuple[str, ...]
    portfolio: Tuple[str, ...]

    # ── 市場掃描 ────────────────────────────────────────────────────
    market_scan_pool: Tuple[str, ...]   # 手動指定掃描母體
    scan_top_n: int                     # 掃描後取前 N 名
    sector_keywords: Tuple[str, ...]    # 從 TWSE 自動篩股的產業關鍵字

    # ── 功能開關 ────────────────────────────────────────────────────
    news_enabled: bool
    chip_data_enabled: bool

    # 投資風格（供 AI 決策參考）：swing=波段, long=長抱
    user_trading_style: str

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
    notion_token: Optional[str]
    notion_database_id: Optional[str]
    telegram_bot_token: Optional[str]
    telegram_chat_id: Optional[str]
    database_url: Optional[str]
    log_level: str
    watchlist: Tuple[str, ...]  # 選股關注清單（尋找進場時機）
    portfolio: Tuple[str, ...]  # 持倉清單（持倉管理、出場判斷）

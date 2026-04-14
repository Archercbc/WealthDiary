from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Optional

import pandas as pd
import yfinance as yf
from tenacity import (
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from config import Config

from . import mysql_quote_store

logger = logging.getLogger(__name__)

_db_initialized = False


def _ensure_mysql() -> None:
    global _db_initialized
    if not _db_initialized:
        mysql_quote_store.try_init()
        _db_initialized = True


def normalize_tw_stock_code(raw: str) -> str:
    """從 '2330'、'2330.TW'、'2330.TWO' 等格式抽出純數字台股代號。"""
    s = raw.strip().upper().replace(" ", "")
    if not s:
        return ""
    for suf in (".TWO", ".TW"):
        if s.endswith(suf):
            s = s[: -len(suf)]
            break
    return "".join(c for c in s if c.isdigit())


@dataclass(frozen=True)
class QuoteBundle:
    ticker: str
    name: str
    ohlcv: pd.DataFrame


def _normalize(df: pd.DataFrame) -> pd.DataFrame:
    if isinstance(df.columns, pd.MultiIndex):
        df = df.copy()
        df.columns = df.columns.get_level_values(0)
    return df


@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=1, max=10),
    retry=retry_if_exception_type(Exception),
    reraise=True,
)
def _download(ticker: str, period: str) -> pd.DataFrame:
    return yf.download(ticker, period=period, progress=False, auto_adjust=True)


def fetch_quote(cfg: Config, ticker: str) -> Optional[QuoteBundle]:
    """
    取得行情 K 線。

    台北時間 **收盤（13:30）之後**：若 MySQL 已有「當日」收盤列且歷史筆數足夠，
    則不再呼叫 yfinance；否則下載並寫回資料庫。
    **收盤前**：一律即時下載（盤中價變動），成功後仍會寫入 DB 供收盤後使用。
    """
    code = normalize_tw_stock_code(ticker)
    if not code:
        logger.warning("無效台股代號：%s", ticker)
        return None

    _ensure_mysql()

    for suffix in (".TW", ".TWO"):
        sym = f"{code}{suffix}"

        cached = mysql_quote_store.load_ohlcv_from_db(sym)
        if cached is not None:
            name, df = cached
            logger.info("使用 MySQL 收盤快取（略過 yfinance）：%s", sym)
            return QuoteBundle(ticker=sym, name=name, ohlcv=df)

        try:
            raw = _download(sym, cfg.yfinance_period)
        except Exception as e:
            logger.info("下載失敗 %s：%s", sym, e)
            continue
        if raw is None or raw.empty:
            if suffix == ".TW":
                logger.warning(
                    "無有效行情 %s，改試上櫃 %s.TWO",
                    sym,
                    code,
                )
            continue
        tk = yf.Ticker(sym)
        try:
            name = str(tk.info.get("shortName") or sym)
        except Exception:
            name = sym
        df = _normalize(raw).sort_index()
        mysql_quote_store.save_ohlcv(sym, name, df)
        return QuoteBundle(ticker=sym, name=name, ohlcv=df)

    logger.warning("無法取得行情（已試 .TW / .TWO）：%s", code)
    return None

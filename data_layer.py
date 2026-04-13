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

logger = logging.getLogger(__name__)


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
    code = normalize_tw_stock_code(ticker)
    if not code:
        logger.warning("無效台股代號：%s", ticker)
        return None

    for suffix in (".TW", ".TWO"):
        sym = f"{code}{suffix}"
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
        return QuoteBundle(ticker=sym, name=name, ohlcv=df)

    logger.warning("無法取得行情（已試 .TW / .TWO）：%s", code)
    return None

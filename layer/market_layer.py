from __future__ import annotations

import json
import logging
import urllib.request
from dataclasses import dataclass
from functools import lru_cache
from urllib.parse import quote
from typing import Optional

import pandas as pd

from config import Config
from layer.l1_data import fetch_quote, normalize_quote_ohlcv

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class MarketState:
    tw_market_score: int
    us_market_score: int
    risk_level: str
    tw_status: str
    us_status: str
    tw_volume_ok: bool
    nasdaq_above_ma20: Optional[bool]
    sox_above_ma20: Optional[bool]
    nvda_tsm_safe: Optional[bool]


def _ma_flags(df: pd.DataFrame) -> dict:
    clean = normalize_quote_ohlcv(df)
    if clean is None or len(clean) < 65:
        return {"available": False}
    close = clean["Close"]
    volume = clean["Volume"]
    last = float(close.iloc[-1])
    prev = float(close.iloc[-2])
    ma20 = float(close.rolling(20).mean().iloc[-1])
    ma60 = float(close.rolling(60).mean().iloc[-1])
    vol_ma20 = float(volume.rolling(20).mean().iloc[-1])
    vol_ratio_20 = float(volume.iloc[-1]) / vol_ma20 if vol_ma20 > 0 else 0.0
    change_pct = (last - prev) / prev * 100.0 if prev else 0.0
    return {
        "available": True,
        "last": last,
        "ma20": ma20,
        "ma60": ma60,
        "above_ma20": last > ma20,
        "above_ma60": last > ma60,
        "ma20_above_ma60": ma20 > ma60,
        "vol_ratio_20": vol_ratio_20,
        "change_pct": change_pct,
    }


def _score_tw(flags: dict) -> tuple[int, str, bool]:
    if not flags.get("available"):
        return 10, "中性", False
    score = 0
    if flags["above_ma20"]:
        score += 8
    if flags["above_ma60"]:
        score += 8
    vol_ok = flags["vol_ratio_20"] >= 0.9
    if vol_ok:
        score += 4
    if flags["above_ma20"] and flags["ma20_above_ma60"]:
        status = "偏多"
    elif not flags["above_ma60"]:
        status = "不追高"
    elif not flags["above_ma20"]:
        status = "謹慎"
    else:
        status = "中性"
    return score, status, vol_ok


@lru_cache(maxsize=8)
def _fetch_yahoo_daily(symbol: str) -> Optional[pd.DataFrame]:
    url = (
        "https://query1.finance.yahoo.com/v8/finance/chart/"
        f"{quote(symbol, safe='')}?range=6mo&interval=1d"
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=12) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        result = ((payload.get("chart") or {}).get("result") or [None])[0]
        if not result:
            return None
        ts = result.get("timestamp") or []
        quote_data = ((result.get("indicators") or {}).get("quote") or [None])[0]
        if not ts or not quote_data:
            return None
        df = pd.DataFrame(
            {
                "Date": pd.to_datetime(ts, unit="s", errors="coerce"),
                "Open": quote_data.get("open") or [],
                "High": quote_data.get("high") or [],
                "Low": quote_data.get("low") or [],
                "Close": quote_data.get("close") or [],
                "Volume": quote_data.get("volume") or [],
            }
        )
        if len(df) < 65:
            return None
        df = df.dropna(subset=["Date", "Close"]).set_index("Date").sort_index()
        for col in ("Open", "High", "Low", "Close", "Volume"):
            df[col] = pd.to_numeric(df[col], errors="coerce")
        return df[["Open", "High", "Low", "Close", "Volume"]]
    except Exception as exc:
        logger.debug("US market proxy unavailable: %s %s", symbol, exc)
        return None


def _score_us() -> tuple[int, str, Optional[bool], Optional[bool], Optional[bool]]:
    nasdaq_df = _fetch_yahoo_daily("^IXIC")
    sox_df = _fetch_yahoo_daily("^SOX")
    nvda_df = _fetch_yahoo_daily("NVDA")
    tsm_df = _fetch_yahoo_daily("TSM")
    nasdaq = _ma_flags(nasdaq_df if nasdaq_df is not None else pd.DataFrame())
    sox = _ma_flags(sox_df if sox_df is not None else pd.DataFrame())
    nvda = _ma_flags(nvda_df if nvda_df is not None else pd.DataFrame())
    tsm = _ma_flags(tsm_df if tsm_df is not None else pd.DataFrame())

    if not nasdaq.get("available") and not sox.get("available"):
        return 10, "美股資料暫缺", None, None, None

    nasdaq_ok = bool(nasdaq.get("above_ma20")) if nasdaq.get("available") else None
    sox_ok = bool(sox.get("above_ma20")) if sox.get("available") else None
    nvda_tsm_safe = None
    drops = []
    for flags in (nvda, tsm):
        if flags.get("available"):
            drops.append(float(flags.get("change_pct", 0.0)) > -3.0)
    if drops:
        nvda_tsm_safe = all(drops)

    score = 0
    if nasdaq_ok:
        score += 7
    if sox_ok:
        score += 7
    if nvda_tsm_safe is True:
        score += 6
    elif nvda_tsm_safe is None:
        score += 3

    if sox_ok is False:
        status = "科技股轉弱"
    elif nasdaq_ok or sox_ok:
        status = "科技股偏多"
    else:
        status = "科技股謹慎"
    return score, status, nasdaq_ok, sox_ok, nvda_tsm_safe


def get_market_state(cfg: Config) -> MarketState:
    try:
        bundle = fetch_quote(cfg, "0050")
        tw_flags = _ma_flags(bundle.ohlcv) if bundle else {"available": False}
    except Exception as exc:
        logger.debug("TW market proxy unavailable: %s", exc)
        tw_flags = {"available": False}
    tw_score, tw_status, tw_volume_ok = _score_tw(tw_flags)
    us_score, us_status, nasdaq_ok, sox_ok, nvda_tsm_safe = _score_us()

    total = tw_score + us_score
    risk_level = "low" if total >= 32 else ("medium" if total >= 20 else "high")
    return MarketState(
        tw_market_score=tw_score,
        us_market_score=us_score,
        risk_level=risk_level,
        tw_status=tw_status,
        us_status=us_status,
        tw_volume_ok=tw_volume_ok,
        nasdaq_above_ma20=nasdaq_ok,
        sox_above_ma20=sox_ok,
        nvda_tsm_safe=nvda_tsm_safe,
    )

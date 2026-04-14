"""
大盤／風險情境：台股 ETF 代理 + 美國費半／NASDAQ 參考（yfinance，失敗則略過）。
"""
from __future__ import annotations

import logging
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

_CTX_CACHE: Dict[str, Any] | None = None


def _mini_trend(sym: str) -> Dict[str, Any]:
    try:
        import yfinance as yf

        h = yf.Ticker(sym).history(period="6d")
        if h is None or h.empty or len(h) < 2:
            return {"available": False, "symbol": sym}
        last = float(h["Close"].iloc[-1])
        prev = float(h["Close"].iloc[-2])
        chg = round((last - prev) / prev * 100, 2) if prev else None
        return {
            "available": True,
            "symbol": sym,
            "last_close": round(last, 2),
            "daily_change_pct": chg,
        }
    except Exception as e:
        logger.debug("%s 擷取失敗：%s", sym, e)
        return {"available": False, "symbol": sym, "reason": str(e)}


def fetch_market_context() -> Dict[str, Any]:
    """每日行程內快取一次。"""
    global _CTX_CACHE
    if _CTX_CACHE is not None:
        return _CTX_CACHE

    try:
        import yfinance as yf

        t = yf.Ticker("0050.TW")
        h = t.history(period="10d")
        if h is None or h.empty or len(h) < 2:
            base: Dict[str, Any] = {"available": False, "reason": "no_tw_history"}
        else:
            last = float(h["Close"].iloc[-1])
            prev = float(h["Close"].iloc[-2])
            chg_pct = round((last - prev) / prev * 100, 2) if prev else None
            ma20 = float(h["Close"].rolling(20).mean().iloc[-1]) if len(h) >= 20 else None
            above_ma20 = last > ma20 if ma20 else None
            base = {
                "available": True,
                "taiwan_broad": {
                    "proxy_symbol": "0050.TW",
                    "last_close": round(last, 2),
                    "prior_close": round(prev, 2),
                    "daily_change_pct": chg_pct,
                    "vs_ma20": {
                        "ma20": round(ma20, 2) if ma20 else None,
                        "close_above_ma20": above_ma20,
                    },
                },
            }

        base["us_semiconductor_etf"] = _mini_trend("SOXX")
        base["nasdaq_composite"] = _mini_trend("^IXIC")
        base["note"] = (
            "0050=台股大盤代理；SOXX=美國半導體 ETF；^IXIC=那斯達克綜合。"
            "僅供相對強弱推理，非投資建議。"
        )
        _CTX_CACHE = base
        return _CTX_CACHE
    except Exception as e:
        logger.debug("market_context 擷取失敗：%s", e)
        _CTX_CACHE = {"available": False, "reason": str(e)}
        return _CTX_CACHE


def reset_market_context_cache() -> None:
    global _CTX_CACHE
    _CTX_CACHE = None

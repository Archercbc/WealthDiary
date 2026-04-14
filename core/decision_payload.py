"""
決策載荷：提供可推理的脈絡（產業、技術位置、財務欄位、大盤與新聞），
避免僅餵「分數＋標籤」導致模型套模板。
"""
from __future__ import annotations

import math
from typing import Any, Dict, FrozenSet, List, Optional

from config import Config
from layer.chip_layer import ChipData, format_chip_for_prompt
from layer.fundamental_layer import FundamentalData, is_tw_etf
from layer.news_layer import NewsItem
from layer.processing_layer import QuantResult
from layer.tw_name_layer import get_entry

from .analysis_types import AnalysisMode


def _num(v: Optional[float]) -> Optional[float]:
    if v is None:
        return None
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    return round(float(v), 6)


def _rr(q: QuantResult) -> Optional[float]:
    diff = q.price - q.stop_loss
    if diff <= 0:
        return None
    return round((q.target_price - q.price) / diff, 4)


def _ma_trend_text(ma5: Any, ma20: Any, ma60: Any) -> str:
    try:
        a, b, c = float(ma5), float(ma20), float(ma60)
    except (TypeError, ValueError):
        return "unknown"
    if a > b > c:
        return "MA5>MA20>MA60"
    if a < b < c:
        return "MA5<MA20<MA60"
    return "mixed"


def _close_vs_ma(price: float, ma: Any) -> str:
    try:
        m = float(ma)
    except (TypeError, ValueError):
        return "unknown"
    if m <= 0:
        return "unknown"
    return "above" if price >= m else "below"


def _build_raw_signals(q: QuantResult) -> Dict[str, Any]:
    e = q.extra
    p = float(q.price)
    return {
        "ma_trend": _ma_trend_text(e.get("ma5"), e.get("ma20"), e.get("ma60")),
        "close_vs_ma20": _close_vs_ma(p, e.get("ma20")),
        "close_vs_ma60": _close_vs_ma(p, e.get("ma60")),
        "ma5": _num(e.get("ma5")),
        "ma20": _num(e.get("ma20")),
        "ma60": _num(e.get("ma60")),
        "close": _num(q.price),
        "rsi_14": _num(q.rsi),
        "macd_hist": e.get("macd_hist"),
        "kd_k": e.get("kd_k"),
        "kd_d": e.get("kd_d"),
        "volume_ratio_vs_ma5": e.get("vol_ratio"),
        "volume_ratio_vs_ma20": e.get("vol_ratio_20"),
        "obv_trend": e.get("obv_trend"),
        "bb_lower": e.get("bb_lo"),
        "bb_upper": e.get("bb_up"),
        "week52_high": e.get("week52_high"),
    }


def _build_stress_signals(q: QuantResult) -> Dict[str, Any]:
    e = q.extra
    wh = e.get("week52_high")
    near_high = False
    try:
        if wh and float(wh) > 0 and q.price:
            near_high = q.price >= float(wh) * 0.97
    except (TypeError, ValueError):
        pass

    vol_drop = False
    try:
        vr = float(e.get("vol_ratio") or 0)
        vol_drop = vr < 0.9
    except (TypeError, ValueError):
        vol_drop = True

    earn_risk = False
    if not is_tw_etf(q.ticker) and q.eps_growth is not None:
        earn_risk = q.eps_growth < 0

    return {
        "price_near_52w_high": near_high,
        "rsi_overbought": q.rsi > 70,
        "rsi_oversold": q.rsi < 30,
        "volume_below_ma5": vol_drop,
        "earnings_yoy_negative": earn_risk,
    }


def _symbol_profile(q: QuantResult) -> Dict[str, Any]:
    code = q.ticker.split(".")[0]
    row = get_entry(code) or {}
    return {
        "code": code,
        "name_zh": q.name_zh or None,
        "name_en": q.name_en or None,
        "market": row.get("market"),
        "industry_label_or_code": row.get("industry"),
        "type": "etf" if is_tw_etf(q.ticker) else "stock",
    }


def _fundamental_depth(fd: Optional[FundamentalData], q: QuantResult) -> Dict[str, Any]:
    if is_tw_etf(q.ticker):
        return {
            "note": "ETF：勿用單一公司估值框架；可看追蹤指數與配息。",
            "dividend_yield": _num(q.dividend_yield),
        }
    if fd is None:
        return {"available": False, "reason": "未取得基本面資料"}
    return {
        "pe_ttm": _num(fd.pe_trailing),
        "pe_forward": _num(fd.pe_forward),
        "pb": _num(fd.pb_ratio),
        "eps_ttm": _num(fd.eps_trailing),
        "eps_forward": _num(fd.eps_forward),
        "eps_growth_yoy": _num(fd.eps_growth_yoy),
        "revenue_growth_yoy": _num(fd.revenue_growth_yoy),
        "roe": _num(fd.roe),
        "gross_margin": _num(fd.gross_margin),
        "operating_margin": _num(fd.operating_margin),
        "dividend_yield": _num(fd.dividend_yield),
        "debt_to_equity": _num(fd.debt_to_equity),
        "current_ratio": _num(fd.current_ratio),
        "analyst_target": _num(fd.analyst_target),
        "analyst_rating": fd.analyst_rating,
        "pe_source": fd.pe_source,
        "data_gaps": [
            "近四季逐季 EPS 走勢、同業本益比中位數：資料源未一併提供，請勿臆測具體數字。",
        ],
    }


def build_decision_payload(
    q: QuantResult,
    modes: FrozenSet[AnalysisMode],
    *,
    from_market_scan: bool = False,
    news: Optional[List[NewsItem]] = None,
    chip: Optional[ChipData] = None,
    portfolio_avg_cost: Optional[float] = None,
    portfolio_shares: Optional[float] = None,
    market_context: Optional[Dict[str, Any]] = None,
    fundamental: Optional[FundamentalData] = None,
    cfg: Optional[Config] = None,
) -> Dict[str, Any]:
    sources: List[str] = []
    if "portfolio" in modes:
        sources.append("portfolio")
    if "watchlist" in modes:
        sources.append("watchlist")
    if from_market_scan:
        sources.append("market_scan")

    chip_block: Dict[str, Any]
    if chip is not None:
        chip_block = {
            "date": chip.trade_date,
            "foreign_net_lots": _num(chip.foreign_net),
            "trust_net_lots": _num(chip.trust_net),
            "dealer_net_lots": _num(chip.dealer_net),
            "total_inst_net_lots": _num(chip.total_inst_net),
            "summary": format_chip_for_prompt(chip),
        }
    else:
        chip_block = {"available": False, "reason": "上櫃/假日/資料延遲"}

    news_lines: List[str] = []
    if news:
        for n in news:
            src = f"（{n.publisher}）" if n.publisher else ""
            news_lines.append(f"• {n.title}{src}")

    position_block: Optional[Dict[str, Any]] = None
    if "portfolio" in modes and portfolio_avg_cost is not None:
        unrealized_pct = None
        if portfolio_avg_cost > 0:
            unrealized_pct = round((q.price - portfolio_avg_cost) / portfolio_avg_cost * 100, 2)
        position_block = {
            "avg_cost": _num(portfolio_avg_cost),
            "shares": _num(portfolio_shares),
            "unrealized_pnl_pct": unrealized_pct,
        }

    style = (cfg.user_trading_style if cfg else "swing").lower()
    if style not in ("swing", "long"):
        style = "swing"

    return {
        "meta": {
            "ticker": q.ticker,
            "name_zh": q.name_zh or None,
            "name_en": q.name_en or None,
            "display_name": q.name,
            "modes": sorted(modes),
            "sources": sources,
            "from_market_scan": from_market_scan,
        },
        "investor_preferences": {
            "timeframe_hint": style,
            "meaning": "swing=波段；long=長抱。此為使用者偏好供推理，非下單指令。",
        },
        "symbol_profile": _symbol_profile(q),
        "scores": {
            "total_0_100": _num(q.score),
            "technical_0_75": _num(q.score_tech),
            "fundamental_0_25": _num(q.score_fund),
        },
        "raw_signals": _build_raw_signals(q),
        "stress_signals": _build_stress_signals(q),
        "fundamental_facts": _fundamental_depth(fundamental, q),
        "market_context": market_context or {"available": False},
        "chip": chip_block,
        "risk": {
            "atr_14": _num(q.atr),
            "suggested_stop": _num(q.stop_loss),
            "suggested_target": _num(q.target_price),
            "risk_reward": _rr(q),
        },
        "trigger_signals": list(q.signals),
        "recent_news": news_lines if news_lines else ["近期無相關新聞"],
        "position": position_block,
    }

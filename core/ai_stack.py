"""
AI 堆疊（合併）：信號／交易計畫、決策 payload、同日快取、Ollama 分析。
原模組：signal_engine、decision_payload、ai_cache、ai_layer。
"""
from __future__ import annotations

import hashlib
import json
import logging
import math
import sqlite3
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, FrozenSet, List, Optional

import ollama

from config import Config
from core.analysis_types import AnalysisMode
from layer.l1_data import get_entry
from layer.l2_intel import (
    ChipData,
    FundamentalData,
    NewsItem,
    fetch_market_context,
    format_chip_for_prompt,
    is_tw_etf,
)
from layer.signals_stock_layer import QuantResult, calc_position

logger = logging.getLogger(__name__)


def _cache_path(cfg: Config) -> Path:
    return Path(cfg.analysis_output_dir) / "ai_response_cache.json"


def _sqlite_cache_path(cfg: Config) -> Path:
    p = Path(cfg.sqlite_cache_path)
    if not p.is_absolute():
        p = Path.cwd() / p
    return p


def _ensure_ai_cache_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ai_analysis_cache (
            cache_key TEXT NOT NULL PRIMARY KEY,
            body TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.commit()


# --- AI 快取（同日同價不重打；SQLite WAL，避免多執行緒寫入 JSON 競態）---
def cache_key(ticker: str, close_price: float) -> str:
    d = date.today().isoformat()
    px = round(float(close_price), 2)
    raw = f"{ticker}|{d}|{px}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def load_cached_analysis(cfg: Config, ticker: str, close_price: float) -> Optional[str]:
    if not cfg.ai_cache_enabled:
        return None
    key = cache_key(ticker, close_price)
    db_path = _sqlite_cache_path(cfg)
    try:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(str(db_path), timeout=30) as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            _ensure_ai_cache_table(conn)
            row = conn.execute(
                "SELECT body FROM ai_analysis_cache WHERE cache_key=?",
                (key,),
            ).fetchone()
        if row and isinstance(row[0], str) and row[0].strip():
            logger.info("AI 快取命中：%s @ %.2f", ticker, close_price)
            return row[0].strip()
    except (OSError, sqlite3.Error) as e:
        logger.debug("AI 快取（SQLite）讀取失敗：%s", e)
    legacy = _cache_path(cfg)
    if not legacy.is_file():
        return None
    try:
        data = json.loads(legacy.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    entry = data.get(key)
    if not isinstance(entry, str) or not entry.strip():
        return None
    logger.info("AI 快取命中（舊 JSON）：%s @ %.2f", ticker, close_price)
    return entry.strip()


def save_cached_analysis(cfg: Config, ticker: str, close_price: float, text: str) -> None:
    if not cfg.ai_cache_enabled or not text.strip():
        return
    key = cache_key(ticker, close_price)
    db_path = _sqlite_cache_path(cfg)
    try:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        now = datetime.now(timezone.utc).isoformat()
        with sqlite3.connect(str(db_path), timeout=30) as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            _ensure_ai_cache_table(conn)
            conn.execute(
                """
                INSERT OR REPLACE INTO ai_analysis_cache (cache_key, body, updated_at)
                VALUES (?, ?, ?)
                """,
                (key, text.strip(), now),
            )
            conn.commit()
    except (OSError, sqlite3.Error) as e:
        logger.warning("寫入 AI 快取（SQLite）失敗：%s", e)


# --- 信號與交易計畫 ---
def _f(v: Any) -> Optional[float]:
    if v is None:
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(x) or math.isinf(x):
        return None
    return x


def _trend_state(q: QuantResult) -> str:
    e = q.extra
    ma5, ma20, ma60 = _f(e.get("ma5")), _f(e.get("ma20")), _f(e.get("ma60"))
    if ma5 and ma20 and ma60 and ma5 > ma20 > ma60:
        return "uptrend"
    if ma5 and ma20 and ma60 and ma5 < ma20 < ma60:
        return "downtrend"
    return "range"


def _ma_state(q: QuantResult) -> str:
    e = q.extra
    p = float(q.price)
    m5, m10, m20, m60 = (
        _f(e.get("ma5")),
        _f(e.get("ma10")),
        _f(e.get("ma20")),
        _f(e.get("ma60")),
    )
    if m5 and m10 and m20 and m60:
        if p > m5 and p > m10 and p > m20 and p > m60:
            return "four_ma_bullish"
    if m5 and m20 and m60 and p > m5 > m20 > m60:
        return "price_above_bull_stack"
    return "weak"


def _volume_state(q: QuantResult) -> str:
    vr = _f(q.extra.get("vol_ratio")) or 0.0
    if vr >= 1.5:
        return "breakout"
    if vr < 0.85:
        return "no_volume"
    return "normal"


def _momentum_state(q: QuantResult) -> str:
    e = q.extra
    hist = _f(e.get("macd_hist"))
    rsi = float(q.rsi)
    if hist is not None and hist < 0 and rsi > 60:
        return "macd_bearish_zone"
    if hist is not None and hist > 0 and rsi < 45:
        return "macd_bullish_pullback"
    if any("MACD轉強" in s for s in q.signals):
        return "macd_turning_up"
    if any("KD金叉" in s for s in q.signals):
        return "kd_golden_cross"
    if hist is not None and hist >= 0:
        return "macd_positive"
    return "mixed"


def _valuation_state(fd: Optional[FundamentalData], q: QuantResult) -> str:
    if is_tw_etf(q.ticker):
        return "etf"
    if fd is None:
        return "unknown"
    pe = fd.pe_trailing
    peg_hint = None
    if pe and fd.eps_growth_yoy and fd.eps_growth_yoy > 0.05:
        g = fd.eps_growth_yoy
        peg_hint = pe / (g * 100) if g else None
    if pe is not None:
        if pe < 12:
            return "cheap"
        if pe <= 25:
            return "fair"
        if pe > 35 and (fd.eps_growth_yoy or 0) < 0.05:
            return "expensive_eps_lag"
        return "expensive"
    if peg_hint is not None and peg_hint < 1.2:
        return "growth_ok"
    return "unknown"


def _growth_state(fd: Optional[FundamentalData], q: QuantResult) -> str:
    if is_tw_etf(q.ticker):
        return "n_a"
    if fd is None:
        return "unknown"
    eg = fd.eps_growth_yoy
    rg = fd.revenue_growth_yoy
    roe = fd.roe
    if eg is not None and eg >= 0.10 and (rg or 0) >= 0.15 and (roe or 0) >= 0.10:
        return "strong"
    if eg is not None and eg >= 0:
        return "moderate"
    if eg is not None and eg < 0:
        return "weak"
    return "unknown"


def _chip_state(chip: Optional[ChipData]) -> str:
    if chip is None:
        return "unknown"
    f = chip.foreign_net
    t = chip.trust_net
    if f is not None and f > 0 and t is not None and t > 0:
        return "foreign_and_trust_buying"
    if f is not None and f > 0:
        return "foreign_buying"
    if t is not None and t > 0:
        return "trust_buying"
    if f is not None and f < 0 and t is not None and t < 0:
        return "institutional_selling"
    return "neutral"


def _portfolio_state(
    modes: FrozenSet[AnalysisMode],
    price: float,
    avg_cost: Optional[float],
) -> str:
    if "portfolio" not in modes:
        return "not_holding"
    if avg_cost is None or avg_cost <= 0:
        return "holding_no_cost"
    pct = (price - avg_cost) / avg_cost * 100
    if pct >= 12:
        return f"profit_{round(pct)}pct"
    if pct <= -8:
        return f"loss_{round(abs(pct))}pct"
    if pct >= 0:
        return f"profit_small_{round(pct)}pct"
    return f"loss_small_{round(abs(pct))}pct"


def _risk_state(q: QuantResult) -> str:
    rsi = float(q.rsi)
    if rsi >= 75:
        return "high"
    if rsi <= 30:
        return "medium"
    return "low"


def _action_hint(q: QuantResult) -> str:
    s = float(q.score)
    if s >= 65:
        return "buy"
    if s >= 45:
        return "wait"
    return "avoid"


def _trend_score_0_100(q: QuantResult) -> int:
    return int(round(min(100.0, max(0.0, float(q.score_tech) / 75.0 * 100.0))))


def build_trade_plan(q: QuantResult, fundamental: Optional[FundamentalData]) -> Dict[str, Any]:
    """
    程式端交易計畫輸入：支撐／壓力／結構破壞／型態／階段（供 LLM 寫成 10 段式，不得憑空捏造價位時以此為準）。
    """
    e = q.extra
    p = float(q.price)
    atr = max(float(q.atr), 1e-6)
    ma5 = _f(e.get("ma5"))
    ma10 = _f(e.get("ma10"))
    ma20 = _f(e.get("ma20"))
    ma60 = _f(e.get("ma60"))
    bb_lo = _f(e.get("bb_lo"))
    bb_up = _f(e.get("bb_up"))
    wh = _f(e.get("week52_high"))

    half = max(atr * 0.6, p * 0.004)
    if ma20:
        s_low = round(ma20 - half, 2)
        s_high = round(min(ma20 + half * 0.4, p * 0.999), 2)
        if s_high < s_low:
            s_low, s_high = s_high, s_low
    else:
        s_low = round(p - 2.2 * atr, 2)
        s_high = round(p - 0.4 * atr, 2)

    anchors_sup: list[str] = []
    if ma20:
        anchors_sup.append("MA20月線")
    if ma60:
        anchors_sup.append("MA60季線")
    if bb_lo:
        anchors_sup.append("布林下軌")
    if ma10:
        anchors_sup.append("MA10短線")

    r_low: Optional[float] = None
    r_high: Optional[float] = None
    anchors_res: list[str] = []
    if wh and wh > p:
        r_low = round(max(p * 1.002, wh * 0.94), 2)
        r_high = round(min(wh * 1.03, wh + atr * 2), 2)
        anchors_res.append("52週高／前高壓力帶")
    if bb_up and bb_up > p:
        if r_low is None:
            r_low = round(max(p, bb_up * 0.96), 2)
        if r_high is None:
            r_high = round(bb_up * 1.02, 2)
        anchors_res.append("布林上軌")
    at = _f(q.analyst_target)
    if at and at > p:
        anchors_res.append("分析師目標參考")

    stop_atr = _f(q.stop_loss) or round(p - 2 * atr, 2)
    breakdown = stop_atr
    basis = "ATR結構停損"
    if ma60 and ma60 < p:
        guard = round(ma60 * 0.992, 2)
        if guard < breakdown:
            breakdown = guard
            basis = "MA60多頭結構守門（與ATR取較嚴）"
        else:
            basis = "ATR停損（高於MA60守門）"

    ts = _trend_state(q)
    ms = _ma_state(q)
    rsi = float(q.rsi)
    if ts == "uptrend" and ms in ("four_ma_bullish", "price_above_bull_stack"):
        pk, plab = "trend", "趨勢多頭"
    elif ma20 and p < ma20 and rsi < 48:
        pk, plab = "rebound", "反彈／站回均線前"
    else:
        pk, plab = "range", "區間整理"

    vs = _volume_state(q)
    if wh and p >= wh * 0.93 and ts == "uptrend":
        ph, phlab = "high_consolidation", "主升段高檔整理"
    elif ts == "uptrend" and vs == "breakout":
        ph, phlab = "main_uptrend", "主升段／放量突破"
    elif ts == "uptrend":
        ph, phlab = "pullback_or_rest", "多頭回檔或強勢整理"
    elif vs == "no_volume" and rsi > 72:
        ph, phlab = "caution", "高檔量縮（提防假突破）"
    else:
        ph, phlab = "watch", "打底／觀望"

    tech_n = _trend_score_0_100(q)
    return {
        "score_breakdown": {
            "total_0_100": round(float(q.score), 2),
            "technical_0_75": round(float(q.score_tech), 2),
            "fundamental_0_25": round(float(q.score_fund), 2),
            "technical_normalized_0_100": tech_n,
            "note": (
                "綜合分=技術+基本面；technical_normalized_0_100 僅為技術分換算到0~100，"
                "不得與綜合分混淆；輸出時請稱「技術換算分」勿稱趨勢分數。"
            ),
        },
        "support_zone": {
            "low": s_low,
            "high": s_high,
            "anchors": anchors_sup,
        },
        "resistance_zone": {
            "low": r_low,
            "high": r_high,
            "anchors": anchors_res,
        },
        "breakdown_level": round(float(breakdown), 2),
        "breakdown_basis": basis,
        "pattern": pk,
        "pattern_label_zh": plab,
        "phase": ph,
        "phase_label_zh": phlab,
        "trend_score_0_100": tech_n,
        "entry_reference_zone": {
            "low": s_low,
            "high": min(s_high + atr * 0.5, p) if s_high else s_low,
            "note": "參考支撐帶與月均線，非保證成交區",
        },
    }


def build_reasoning_states(
    q: QuantResult,
    modes: FrozenSet[AnalysisMode],
    *,
    chip: Optional[ChipData] = None,
    fundamental: Optional[FundamentalData] = None,
    portfolio_avg_cost: Optional[float] = None,
    from_market_scan: bool = False,
    cfg: Optional[Config] = None,
) -> Dict[str, Any]:
    e = q.extra
    code = q.ticker.split(".")[0]
    trade_plan = build_trade_plan(q, fundamental)
    key_levels = {
        "support": _f(e.get("ma20")),
        "stop": trade_plan.get("breakdown_level") or _f(q.stop_loss),
        "target": _f(q.target_price),
        "support_band": trade_plan.get("support_zone"),
        "resistance_band": trade_plan.get("resistance_zone"),
    }
    out: Dict[str, Any] = {
        "ticker": code,
        "name": q.name_zh or q.name,
        "trend_state": _trend_state(q),
        "ma_state": _ma_state(q),
        "volume_state": _volume_state(q),
        "momentum_state": _momentum_state(q),
        "valuation_state": _valuation_state(fundamental, q),
        "growth_state": _growth_state(fundamental, q),
        "chip_state": _chip_state(chip),
        "portfolio_state": _portfolio_state(modes, q.price, portfolio_avg_cost),
        "risk_state": _risk_state(q),
        "event_state": "scan_candidate" if from_market_scan else "none",
        "key_levels": key_levels,
        "trade_plan": trade_plan,
        "trend_score_0_100": trade_plan.get("trend_score_0_100"),
        "action_hint": _action_hint(q),
        "signals_highlight": [
            s for s in q.signals
            if "四海" in s or "52" in s or "KD" in s or "MACD" in s
        ][:6],
    }
    if cfg is not None and getattr(cfg, "total_capital", 0) > 0:
        out["position_advice"] = calc_position(
            float(q.price),
            float(q.stop_loss),
            float(cfg.total_capital),
            risk_pct=float(cfg.capital_per_trade_pct),
        )
    else:
        out["position_advice"] = {
            "lots": 0,
            "note": "未設定 TOTAL_CAPITAL",
            "method": "fixed_risk",
        }
    return out

# --- 決策載荷 ---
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
        "ma10": _num(e.get("ma10")),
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

    reasoning_states = build_reasoning_states(
        q,
        modes,
        chip=chip,
        fundamental=fundamental,
        portfolio_avg_cost=portfolio_avg_cost,
        from_market_scan=from_market_scan,
        cfg=cfg,
    )

    return {
        "reasoning_states": reasoning_states,
        "position_advice": reasoning_states.get("position_advice"),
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


_SYSTEM = """
你是協助台股投資人做「質化推理與風險盤點」的助理。輸入中的 JSON 為程式計算出的觀測事實與狀態欄位，請只依其內容推理，勿捏造價量或財報數字。
請用繁體中文、條列清楚；語氣中性，不提供明確買賣指令或保證報酬。若 reasoning_states 要求 ①～⑪ 等段落，請依序涵蓋；缺資料處請明說「資料不足／未提供」，勿臆測。
""".strip()

_SYSTEM_SCAN = """
你是專注台股短線波段的量化分析助理。輸入為程式計算的事實數據。

【分析重點 - 請依序回答】
① 【結論】買進 / 觀望 / 迴避（必須明確選一個）
② 【進場條件】現在可以進場，還是需要等什麼條件？
③ 【關鍵信號】最強的 2-3 個技術信號是什麼？
④ 【停損邏輯】為何停在這個位置？跌破代表什麼？
⑤ 【目標與出場】預期漲到哪裡？分批出場區間？
⑥ 【風險提示】最大的 1-2 個風險？

語言：繁體中文，每段 2-3 句，總長不超過 400 字。
數字：直接用 JSON 內的數值，勿捏造。
""".strip()


_TRADER_PLAN = """
{header_line}

【交易計畫卡（摘要骨架）】
請在全文開頭簡述：① 趨勢與型態 ② 關鍵價區與假設 ③ 主要風險（技術／基本面／籌碼／事件）④ 與使用者情境（持倉／關注／掃描命中）的對應。
停損、目標與部位相關數字以 JSON 內欄位為準；若與敘述衝突，以 JSON 為準。
""".strip()


# --- Ollama 分析 ---
def _task_line(modes: FrozenSet[AnalysisMode], from_scan: bool) -> str:
    parts: list[str] = []
    if modes == frozenset({"watchlist", "portfolio"}):
        parts.append("情境：同時在持倉與關注清單。")
    elif "portfolio" in modes:
        parts.append("情境：現有持倉，以部位管理為主。")
    else:
        parts.append("情境：關注未持倉，以是否進場為主。")
    if from_scan:
        parts.append("（來源：市場掃描命中）")
    return " ".join(parts)


def _header_line(
    q: QuantResult,
    recommend_rank: Optional[int],
    payload: Dict[str, Any],
) -> str:
    code = q.ticker.split(".")[0]
    zh = (q.name_zh or "").strip()
    name_disp = zh or q.name
    rs = payload.get("reasoning_states") or {}
    tp = rs.get("trade_plan") or {}
    pat = tp.get("pattern_label_zh") or "—"
    sb = tp.get("score_breakdown") or {}
    tech_norm = sb.get("technical_normalized_0_100")
    if tech_norm is None:
        tech_norm = int(round(min(100.0, max(0.0, float(q.score_tech) / 75.0 * 100.0))))
    if recommend_rank is not None:
        lead = f"📌【今日推薦 #{recommend_rank}】{name_disp} {code}（{name_disp}）"
    else:
        lead = f"📌【交易計畫】{name_disp} {code}（{name_disp}）"
    return (
        f"{lead}\n"
        f"現價：{q.price:.2f}｜綜合{q.score:.0f}/100（技{q.score_tech:.0f}/75+基{q.score_fund:.0f}/25）｜"
        f"技術換算{tech_norm}/100｜型態：{pat}"
    )


def build_unified_prompt(
    q: QuantResult,
    modes: FrozenSet[AnalysisMode],
    cfg: Config,
    *,
    from_market_scan: bool = False,
    news: Optional[List[NewsItem]] = None,
    chip: Optional[ChipData] = None,
    portfolio_avg_cost: Optional[float] = None,
    portfolio_shares: Optional[float] = None,
    fundamental: Optional[FundamentalData] = None,
    recommend_rank: Optional[int] = None,
    include_embedded_system: bool = True,
) -> str:
    mctx = fetch_market_context()
    payload = build_decision_payload(
        q,
        modes,
        from_market_scan=from_market_scan,
        news=news,
        chip=chip,
        portfolio_avg_cost=portfolio_avg_cost,
        portfolio_shares=portfolio_shares,
        market_context=mctx,
        fundamental=fundamental,
        cfg=cfg,
    )
    hl = _header_line(q, recommend_rank, payload)
    card = _TRADER_PLAN.format(header_line=hl)
    rs = payload.get("reasoning_states") or {}
    tail = {k: v for k, v in payload.items() if k != "reasoning_states"}
    parts: List[str] = []
    if include_embedded_system:
        parts.append(_SYSTEM_SCAN if from_market_scan else _SYSTEM)
    parts.extend(
        [
            f"【情境】{_task_line(modes, from_market_scan)}",
            card,
            "【結論型狀態 reasoning_states】（撰寫 ①～⑪ 的主要依據）",
            json.dumps(rs, ensure_ascii=False, indent=2),
            "【補充脈絡】（細節參考；勿整段照抄）",
            json.dumps(tail, ensure_ascii=False, indent=2),
        ]
    )
    return "\n\n".join(parts)


def generate_analysis(
    cfg: Config,
    q: QuantResult,
    modes: FrozenSet[AnalysisMode] | None = None,
    mode: AnalysisMode | None = None,
    *,
    from_market_scan: bool = False,
    news: Optional[List[NewsItem]] = None,
    chip: Optional[ChipData] = None,
    portfolio_avg_cost: Optional[float] = None,
    portfolio_shares: Optional[float] = None,
    fundamental: Optional[FundamentalData] = None,
    recommend_rank: Optional[int] = None,
) -> str:
    if modes is not None:
        ms = modes
    elif mode is not None:
        ms = frozenset({mode})
    else:
        ms = frozenset({"watchlist"})
    cached = load_cached_analysis(cfg, q.ticker, q.price)
    if cached:
        return cached
    prompt = build_unified_prompt(
        q,
        ms,
        cfg,
        from_market_scan=from_market_scan,
        news=news,
        chip=chip,
        portfolio_avg_cost=portfolio_avg_cost,
        portfolio_shares=portfolio_shares,
        fundamental=fundamental,
        recommend_rank=recommend_rank,
        include_embedded_system=False,
    )
    system_text = _SYSTEM_SCAN if from_market_scan else _SYSTEM
    client = ollama.Client(host=cfg.ollama_host)
    resp = client.generate(
        model=cfg.ollama_model,
        system=system_text,
        prompt=prompt,
        options={
            "temperature": float(cfg.ollama_temperature),
            "num_predict": int(cfg.ollama_num_predict),
        },
    )
    text = (resp.get("response") or "").strip()
    save_cached_analysis(cfg, q.ticker, q.price, text)
    return text

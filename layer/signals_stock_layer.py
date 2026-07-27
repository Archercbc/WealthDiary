"""單券量化：技術／基本面評分、analyze、部位試算。"""
from __future__ import annotations

import logging
import math
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd

from config import Config
from layer.l1_data import QuoteBundle, normalize_quote_ohlcv, resolve_names_for_ticker
from layer.l2_intel import FundamentalData, is_tw_etf

logger = logging.getLogger(__name__)


def effective_ai_score_threshold(cfg: Config) -> float:
    """IC 模式綜合分尺度不同；未設覆寫時約為 SCORE_THRESHOLD×0.84。"""
    if getattr(cfg, "factor_ic_scoring_enabled", False):
        override = getattr(cfg, "score_threshold_ic_override", None)
        if override is not None:
            return float(override)
        return float(cfg.score_threshold) * 0.84
    return float(cfg.score_threshold)


def calc_position(
    price: float,
    stop_loss: float,
    total_capital: float,
    risk_pct: float = 0.02,
    lot_size: int = 1000,
) -> Dict[str, Any]:
    if total_capital <= 0 or price <= 0 or not math.isfinite(price):
        return {"lots": 0, "note": "未設定資金或價格無效", "method": "fixed_risk"}
    if price <= stop_loss or not math.isfinite(stop_loss):
        return {"lots": 0, "note": "停損無效（需低於現價）", "method": "fixed_risk"}

    max_loss_budget = total_capital * risk_pct
    loss_per_share = price - stop_loss
    if loss_per_share <= 0:
        return {"lots": 0, "note": "停損距離非正", "method": "fixed_risk"}

    max_shares = max_loss_budget / loss_per_share
    lots = int(max_shares / lot_size)
    if lots <= 0:
        need = lot_size * loss_per_share
        return {
            "lots": 0,
            "note": (
                f"資金不足：停損距{loss_per_share:.2f}元/股，"
                f"若買 1 張至少需約 {need:,.0f} 元風險預算（{risk_pct:.0%}×資金）"
            ),
            "method": "fixed_risk",
        }

    actual_shares = lots * lot_size
    max_loss = actual_shares * loss_per_share
    entry_cost = actual_shares * price
    rp = max_loss / total_capital * 100 if total_capital > 0 else 0.0
    return {
        "lots": lots,
        "shares": actual_shares,
        "entry_cost": round(entry_cost, 0),
        "max_loss": round(max_loss, 0),
        "risk_pct_actual": round(rp, 2),
        "method": "fixed_risk",
        "note": (
            f"停損距 {loss_per_share:.2f} 元，最大虧損約 {max_loss:,.0f} 元（佔資金 {rp:.1f}%）"
        ),
    }


# ── 技術面規則（滿分 75）──────────────────────────────────────────
_TECH_RULES: List[Tuple[str, float]] = [
    ("四海遊龍",     18.0),   # 收盤站上 MA5/10/20/60
    ("MA多頭排列",   20.0),   # MA5 > MA20 > MA60
    ("MA短期翻多",   10.0),   # MA5 剛上穿 MA20
    ("MACD轉強",    15.0),   # Histogram 由負轉正
    ("KD金叉",      10.0),   # K 上穿 D
    ("量價齊揚",    12.0),   # 量比 >= 1.5x
    ("溫和放量",     6.0),   # 量比 1.2x ~ 1.5x
    ("RSI健康偏多", 10.0),   # RSI 40~65（最佳進場區）
    ("RSI動能延伸",  5.0),   # RSI 65~75（強勢延伸，部分分）
    ("RSI超賣反彈", 10.0),   # RSI < 35
    ("RSI極度超賣",  5.0),   # RSI < 25（疊加）
    ("近52週高",     8.0),   # 收盤在高點 97% 以上
    ("布林下軌反彈", 7.0),   # 前日跌破下軌，今日回站
]

# ── 基本面規則（滿分 25）──────────────────────────────────────────
_FUND_RULES: List[Tuple[str, float]] = [
    ("本益比合理",    8.0),   # PE 10~25
    ("EPS正成長",     7.0),   # EPS YoY > 10%
    ("高殖利率",      5.0),   # 殖利率 >= 4%
    ("ROE優良",       5.0),   # ROE >= 15%
]


@dataclass(frozen=True)
class QuantResult:
    ticker: str
    name: str                 # 顯示用：優先中文簡稱
    name_zh: str              # tw_stock_names.json；可能為空
    name_en: str              # 英文名／代號
    price: float
    rsi: float
    score: float
    score_tech: float             # 技術面分數（最高 75）
    score_fund: float             # 基本面分數（最高 25）
    pass_ai: bool
    signals: Tuple[str, ...]      # 所有觸發信號
    status_text: str
    atr: float
    stop_loss: float
    target_price: float
    vol_ratio: float
    # 基本面快照（直接存，方便 prompt 取用）
    pe: Optional[float]
    eps: Optional[float]
    eps_growth: Optional[float]
    dividend_yield: Optional[float]
    roe: Optional[float]
    pb: Optional[float]
    analyst_target: Optional[float]
    analyst_rating: Optional[str]
    extra: Dict[str, Any]


def _indicators(df: pd.DataFrame) -> pd.DataFrame:
    close  = df["Close"].squeeze()
    high   = df["High"].squeeze()
    low    = df["Low"].squeeze()
    volume = df["Volume"].squeeze()
    out    = df.copy()

    out["MA5"]  = close.rolling(5).mean()
    out["MA10"] = close.rolling(10).mean()
    out["MA20"] = close.rolling(20).mean()
    out["MA60"] = close.rolling(60).mean()

    delta = close.diff()
    gain  = delta.where(delta > 0, 0.0).rolling(14).mean()
    loss  = (-delta.where(delta < 0, 0.0)).rolling(14).mean()
    out["RSI"] = 100 - (100 / (1 + (gain / loss)))

    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    macd  = ema12 - ema26
    out["Hist"] = macd - macd.ewm(span=9, adjust=False).mean()

    ll9   = low.rolling(9).min()
    hh9   = high.rolling(9).max()
    denom = hh9 - ll9
    raw_k = ((close - ll9) / denom.where(denom != 0, 1)) * 100
    out["K"] = raw_k.ewm(com=2, adjust=False).mean()
    out["D"] = out["K"].ewm(com=2, adjust=False).mean()

    prev_close = close.shift(1)
    tr = pd.concat(
        [high - low,
         (high - prev_close).abs(),
         (low  - prev_close).abs()],
        axis=1,
    ).max(axis=1)
    out["ATR"] = tr.ewm(span=14, adjust=False).mean()

    std20         = close.rolling(20).std()
    out["BB_MID"] = out["MA20"]
    out["BB_UP"]  = out["MA20"] + 2 * std20
    out["BB_LO"]  = out["MA20"] - 2 * std20

    direction  = close.diff().map(lambda x: 1 if x > 0 else (-1 if x < 0 else 0))
    out["OBV"] = (direction * volume).cumsum()
    out["VOL_MA5"] = volume.rolling(5).mean()
    out["VOL_MA20"] = volume.rolling(20).mean()

    return out


def _simple_indicators(df: pd.DataFrame) -> pd.DataFrame:
    close = df["Close"].squeeze()
    high = df["High"].squeeze()
    low = df["Low"].squeeze()
    volume = df["Volume"].squeeze()
    out = df.copy()
    out["MA5"] = close.rolling(5).mean()
    out["MA10"] = close.rolling(10).mean()
    out["MA20"] = close.rolling(20).mean()
    out["MA60"] = close.rolling(60).mean()
    out["VOL_MA5"] = volume.rolling(5).mean()
    out["VOL_MA20"] = volume.rolling(20).mean()
    prev_close = close.shift(1)
    tr = pd.concat(
        [
            high - low,
            (high - prev_close).abs(),
            (low - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    out["ATR"] = tr.ewm(span=14, adjust=False).mean()
    return out


def build_indicator_frame(bundle: QuoteBundle, cfg: Optional[Config] = None) -> Optional[pd.DataFrame]:
    """供掃描與外部模組重用，與 analyze() 相同指標欄位。"""
    clean = normalize_quote_ohlcv(bundle.ohlcv.copy())
    if clean is None or clean.empty:
        return None
    df = _simple_indicators(clean) if cfg is not None and cfg.use_simple_mode else _indicators(clean)
    if len(df) < 65:
        return None
    return df


def _score_tech(
    price: float,
    ma5: float, ma5_prev: float,
    ma10: float,
    ma20: float, ma20_prev: float,
    ma60: float,
    rsi: float,
    hist_prev: float, hist_now: float,
    k_prev: float, k_now: float,
    d_prev: float, d_now: float,
    volume: float, vol_ma5: float,
    week52_high: float,
    bb_lo_prev: float, bb_lo_now: float,
    close_prev: float,
) -> Tuple[float, List[str]]:
    vol_ratio_val = volume / vol_ma5 if vol_ma5 > 0 else 0.0

    checks: Dict[str, bool] = {
        "四海遊龍":     price > ma5 and price > ma10 and price > ma20 and price > ma60,
        "MA多頭排列":   price > ma5 > ma20 > ma60,
        "MA短期翻多":   ma5_prev <= ma20_prev and ma5 > ma20,
        "MACD轉強":    hist_prev < 0 and hist_now > 0,
        "KD金叉":      k_prev <= d_prev and k_now > d_now,
        "量價齊揚":    vol_ratio_val >= 1.5,
        "溫和放量":    1.2 <= vol_ratio_val < 1.5,
        "RSI健康偏多": 40.0 <= rsi <= 65.0,
        "RSI動能延伸": 65.0 < rsi <= 75.0,
        "RSI超賣反彈": rsi < 35.0,
        "RSI極度超賣": rsi < 25.0,
        "近52週高":    week52_high > 0 and price >= week52_high * 0.97,
        "布林下軌反彈": close_prev < bb_lo_prev and price >= bb_lo_now,
    }

    fired: List[str] = []
    total = 0.0
    for name, pts in _TECH_RULES:
        if name == "MA多頭排列" and checks.get("四海遊龍"):
            continue
        # 互斥：MA 排列已成立就不算翻多
        if name == "MA短期翻多" and checks["MA多頭排列"]:
            continue
        # 互斥：爆量和溫和不重複
        if name == "溫和放量" and checks["量價齊揚"]:
            continue
        # RSI 偏多系列和超賣系列互斥（大方向不同）
        if name in ("RSI健康偏多", "RSI動能延伸") and checks["RSI超賣反彈"]:
            continue
        if name in ("RSI超賣反彈", "RSI極度超賣") and (
            checks["RSI健康偏多"] or checks["RSI動能延伸"]
        ):
            continue
        if checks.get(name, False):
            fired.append(name)
            total += pts

    return min(total, 75.0), fired


def _score_fund_etf(fd: FundamentalData) -> Tuple[float, List[str]]:
    """ETF：不以 PE/EPS/ROE 評分，改以殖利率與中性配置權重。"""
    fired: List[str] = []
    total = 12.0
    fired.append("ETF指數配置")
    y = fd.dividend_yield
    if y is not None:
        if y >= 0.04:
            fired.append("高殖利率")
            total += 10.0
        elif y >= 0.02:
            fired.append("殖利率尚可")
            total += 6.0
        elif y > 0:
            fired.append("有配息")
            total += 3.0
    return min(total, 25.0), fired


def _score_fund(fd: Optional[FundamentalData]) -> Tuple[float, List[str]]:
    """基本面評分，最高 25 分。fd 為 None 時直接回傳 0。"""
    if fd is None:
        return 0.0, []

    if is_tw_etf(fd.ticker):
        return _score_fund_etf(fd)

    fired: List[str] = []
    total = 0.0

    # 本益比：10~25 為合理區，太低可能地雷，太高太貴
    if fd.pe_trailing and 10.0 <= fd.pe_trailing <= 25.0:
        fired.append("本益比合理")
        total += 8.0
    elif fd.pe_trailing and 25.0 < fd.pe_trailing <= 35.0:
        # 成長型股票可接受較高 PE，給半分
        fired.append("本益比偏高")
        total += 3.0

    # EPS 年增率 > 10% 為成長
    if fd.eps_growth_yoy and fd.eps_growth_yoy >= 0.10:
        fired.append("EPS正成長")
        total += 7.0
    elif fd.eps_growth_yoy and fd.eps_growth_yoy >= 0.0:
        # 正成長但 < 10%，給部分分
        total += 3.0

    # 殖利率：台股 4% 以上算高殖利率
    if fd.dividend_yield and fd.dividend_yield >= 0.04:
        fired.append("高殖利率")
        total += 5.0
    elif fd.dividend_yield and fd.dividend_yield >= 0.02:
        total += 2.0

    # ROE >= 15% 代表獲利能力強
    if fd.roe and fd.roe >= 0.15:
        fired.append("ROE優良")
        total += 5.0
    elif fd.roe and fd.roe >= 0.08:
        total += 2.0

    return min(total, 25.0), fired


def _stop_loss_atr_and_ma60(price: float, atr: float, ma60: float) -> float:
    """ATR 停損與 MA60 多頭結構守門取較嚴（較低價），與 ai_stack.build_trade_plan 邏輯一致。"""
    stop_atr = round(price - 2 * atr, 2)
    if ma60 > 0 and ma60 < price:
        guard = round(ma60 * 0.992, 2)
        if guard < stop_atr:
            return guard
    return stop_atr


def analyze(
    cfg: Config,
    bundle: QuoteBundle,
    fd: Optional[FundamentalData] = None,
    *,
    ic_score_tech: Optional[float] = None,
    ic_factor_z: Optional[Dict[str, float]] = None,
    ic_combo_z: Optional[float] = None,
) -> Optional[QuantResult]:
    clean = normalize_quote_ohlcv(bundle.ohlcv.copy())
    if clean is None or clean.empty:
        logger.warning("OHLCV 無法正規化：%s", bundle.ticker)
        return None
    df = _simple_indicators(clean) if cfg.use_simple_mode else _indicators(clean)
    if len(df) < 65:
        logger.warning("資料列數不足（需 ≥65）：%s", bundle.ticker)
        return None

    lat = df.iloc[-1]
    prv = df.iloc[-2]

    price      = float(lat["Close"])
    atr        = float(lat["ATR"])
    volume     = float(lat["Volume"])
    vol_ma5_v  = float(lat["VOL_MA5"])
    vol_ma20_v = float(lat["VOL_MA20"])
    vol_ratio  = round(volume / vol_ma5_v, 2) if vol_ma5_v > 0 else 0.0
    vol_ratio_20 = (
        round(volume / vol_ma20_v, 2) if vol_ma20_v > 0 else 0.0
    )
    week52_high = float(df["Close"].rolling(252, min_periods=60).max().iloc[-1])

    if cfg.use_simple_mode:
        ma5 = float(lat["MA5"])
        ma10 = float(lat["MA10"])
        ma20 = float(lat["MA20"])
        ma60 = float(lat["MA60"])
        ma_score = 0.0
        simple_signals: List[str] = []
        if price > ma5:
            ma_score += 5.0
        if price > ma10:
            ma_score += 5.0
        if price > ma20:
            ma_score += 8.0
        if price > ma60:
            ma_score += 8.0
        if ma5 > ma20:
            ma_score += 4.0
        if price > ma5 and price > ma10 and price > ma20 and price > ma60:
            simple_signals.append("四海遊龍")
        if ma5 > ma20:
            simple_signals.append("MA5 > MA20")
        if vol_ratio > 1.5:
            vol_score = 15.0
            simple_signals.append("量比 > 1.5")
        elif vol_ratio >= 1.2:
            vol_score = 10.0
            simple_signals.append("量比 1.2~1.5")
        elif vol_ratio >= 1.0:
            vol_score = 5.0
        else:
            vol_score = 0.0
        total_score = round(ma_score + vol_score, 1)
        name_zh, name_en, display_name = resolve_names_for_ticker(bundle.ticker, bundle.name)
        extra_base: Dict[str, Any] = {
            "ma5": round(ma5, 2),
            "ma10": round(ma10, 2),
            "ma20": round(ma20, 2),
            "ma60": round(ma60, 2),
            "week52_high": round(week52_high, 2),
            "vol_ratio": vol_ratio,
            "vol_ratio_20": vol_ratio_20,
            "simple_ma_score": ma_score,
            "simple_volume_score": vol_score,
        }
        return QuantResult(
            ticker=bundle.ticker,
            name=display_name,
            name_zh=name_zh,
            name_en=name_en,
            price=price,
            rsi=50.0,
            score=total_score,
            score_tech=round(total_score, 1),
            score_fund=0.0,
            pass_ai=False,
            signals=tuple(simple_signals),
            status_text=" / ".join(simple_signals) if simple_signals else "觀察",
            atr=round(atr, 2),
            stop_loss=_stop_loss_atr_and_ma60(price, atr, ma20),
            target_price=round(price + 3 * atr, 2),
            vol_ratio=vol_ratio,
            pe=fd.pe_trailing if fd else None,
            eps=fd.eps_trailing if fd else None,
            eps_growth=fd.eps_growth_yoy if fd else None,
            dividend_yield=fd.dividend_yield if fd else None,
            roe=fd.roe if fd else None,
            pb=fd.pb_ratio if fd else None,
            analyst_target=fd.analyst_target if fd else None,
            analyst_rating=fd.analyst_rating if fd else None,
            extra=extra_base,
        )

    rsi = float(lat["RSI"])

    if ic_score_tech is not None:
        tech_signals = ["因子IC加權"]
        if ic_factor_z:
            ranked = sorted(
                ic_factor_z.items(),
                key=lambda kv: abs(kv[1]),
                reverse=True,
            )[:6]
            tech_signals.extend(f"F:{k}(z={v:+.2f})" for k, v in ranked)
        score_tech = float(ic_score_tech)
    else:
        score_tech, tech_signals = _score_tech(
            price=price,
            ma5=float(lat["MA5"]),       ma5_prev=float(prv["MA5"]),
            ma10=float(lat["MA10"]),
            ma20=float(lat["MA20"]),     ma20_prev=float(prv["MA20"]),
            ma60=float(lat["MA60"]),
            rsi=rsi,
            hist_prev=float(prv["Hist"]), hist_now=float(lat["Hist"]),
            k_prev=float(prv["K"]),       k_now=float(lat["K"]),
            d_prev=float(prv["D"]),       d_now=float(lat["D"]),
            volume=volume,                vol_ma5=vol_ma5_v,
            week52_high=week52_high,
            bb_lo_prev=float(prv["BB_LO"]), bb_lo_now=float(lat["BB_LO"]),
            close_prev=float(prv["Close"]),
        )

    tech_raw_75 = float(score_tech)
    if rsi > 75.0:
        pen = min(12.0, max(6.0, score_tech * 0.12))
        score_tech = max(0.0, score_tech - pen)
        tech_signals = list(tech_signals) + ["RSI過熱(>75)扣分"]

    score_fund, fund_signals = _score_fund(fd)
    all_signals = tuple(tech_signals + fund_signals)
    total_score = round(score_tech + score_fund, 1)

    name_zh, name_en, display_name = resolve_names_for_ticker(bundle.ticker, bundle.name)

    extra_base: Dict[str, Any] = {
            "ma5":          round(float(lat["MA5"]),   2),
            "ma10":         round(float(lat["MA10"]),  2),
            "ma20":         round(float(lat["MA20"]),  2),
            "ma60":         round(float(lat["MA60"]),  2),
            "macd_hist":    round(float(lat["Hist"]),  4),
            "kd_k":         round(float(lat["K"]),     1),
            "kd_d":         round(float(lat["D"]),     1),
            "bb_up":        round(float(lat["BB_UP"]), 2),
            "bb_lo":        round(float(lat["BB_LO"]), 2),
            "obv_trend":    "上升" if float(lat["OBV"]) > float(df["OBV"].iloc[-6]) else "下降",
            "week52_high":  round(week52_high, 2),
            "vol_ratio":    vol_ratio,
            "vol_ratio_20": vol_ratio_20,
    }
    if ic_score_tech is not None:
        extra_base["factor_ic"] = {
            "mode": "xs_z_ic",
            "z": dict(ic_factor_z) if ic_factor_z else {},
            "combo_z": ic_combo_z,
            "tech_raw_75": tech_raw_75,
        }

    return QuantResult(
        ticker=bundle.ticker,
        name=display_name,
        name_zh=name_zh,
        name_en=name_en,
        price=price,
        rsi=rsi,
        score=total_score,
        score_tech=round(score_tech, 1),
        score_fund=round(score_fund, 1),
        pass_ai=total_score >= effective_ai_score_threshold(cfg),
        signals=all_signals,
        status_text="、".join(all_signals) if all_signals else "無明顯信號",
        atr=round(atr, 2),
        stop_loss=_stop_loss_atr_and_ma60(price, atr, float(lat["MA60"])),
        target_price=round(price + 3 * atr, 2),
        vol_ratio=vol_ratio,
        pe=fd.pe_trailing if fd else None,
        eps=fd.eps_trailing if fd else None,
        eps_growth=fd.eps_growth_yoy if fd else None,
        dividend_yield=fd.dividend_yield if fd else None,
        roe=fd.roe if fd else None,
        pb=fd.pb_ratio if fd else None,
        analyst_target=fd.analyst_target if fd else None,
        analyst_rating=fd.analyst_rating if fd else None,
        extra=extra_base,
    )


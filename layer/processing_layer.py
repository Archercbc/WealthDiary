"""
量化處理與評分：技術面 + 基本面合併評分（0-base，滿分 100）。
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd

from config import Config
from .data_layer import QuoteBundle
from .fundamental_layer import FundamentalData, is_tw_etf
from .tw_name_layer import resolve_names_for_ticker

logger = logging.getLogger(__name__)

# ── 技術面規則（滿分 75）──────────────────────────────────────────
_TECH_RULES: List[Tuple[str, float]] = [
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
    name_en: str              # yfinance shortName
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


def build_indicator_frame(bundle: QuoteBundle) -> Optional[pd.DataFrame]:
    """供掃描與外部模組重用，與 analyze() 相同指標欄位。"""
    df = _indicators(bundle.ohlcv)
    if len(df) < 65:
        return None
    return df


def _score_tech(
    price: float,
    ma5: float, ma5_prev: float,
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


def analyze(
    cfg: Config,
    bundle: QuoteBundle,
    fd: Optional[FundamentalData] = None,
) -> Optional[QuantResult]:
    df = _indicators(bundle.ohlcv)
    if len(df) < 65:
        logger.warning("資料列數不足（需 ≥65）：%s", bundle.ticker)
        return None

    lat = df.iloc[-1]
    prv = df.iloc[-2]

    price      = float(lat["Close"])
    rsi        = float(lat["RSI"])
    atr        = float(lat["ATR"])
    volume     = float(lat["Volume"])
    vol_ma5_v  = float(lat["VOL_MA5"])
    vol_ma20_v = float(lat["VOL_MA20"])
    vol_ratio  = round(volume / vol_ma5_v, 2) if vol_ma5_v > 0 else 0.0
    vol_ratio_20 = (
        round(volume / vol_ma20_v, 2) if vol_ma20_v > 0 else 0.0
    )
    week52_high = float(df["Close"].rolling(252, min_periods=60).max().iloc[-1])

    score_tech, tech_signals = _score_tech(
        price=price,
        ma5=float(lat["MA5"]),       ma5_prev=float(prv["MA5"]),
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

    score_fund, fund_signals = _score_fund(fd)
    all_signals = tuple(tech_signals + fund_signals)
    total_score = round(score_tech + score_fund, 1)

    name_zh, name_en, display_name = resolve_names_for_ticker(bundle.ticker, bundle.name)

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
        pass_ai=total_score >= cfg.score_threshold,
        signals=all_signals,
        status_text="、".join(all_signals) if all_signals else "無明顯信號",
        atr=round(atr, 2),
        stop_loss=round(price - 2 * atr, 2),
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
        extra={
            "ma5":          round(float(lat["MA5"]),   2),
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
        },
    )
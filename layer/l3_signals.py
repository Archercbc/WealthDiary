"""L3 因子、量化評分、掃描與兩階段篩選。"""
from __future__ import annotations

# ─── factors.py ───


import json
import logging
import math
from pathlib import Path
from typing import Dict, Tuple

import pandas as pd

from config import Config

logger = logging.getLogger(__name__)

# --- ic_weights_store ---

DEFAULT_IC_WEIGHTS: Dict[str, float] = {
    "mom_5d": 0.10,
    "mom_10d": 0.06,
    "mom_20d": 0.12,
    "mom_60d": 0.08,
    "macd_hist_n": 0.10,
    "rsi_mean_rev": 0.08,
    "vol_ratio": 0.10,
    "vol_ratio_20": 0.04,
    "bb_pct_b": 0.06,
    "kd_diff": 0.05,
    "ma5_ma20_spread": 0.07,
    "hist_delta": 0.06,
    "ret_1d": 0.04,
    "obv_slope": 0.04,
}


def load_ic_weights(cfg: Config) -> Dict[str, float]:
    path = Path(cfg.factor_ic_weights_path)
    if not path.is_absolute():
        path = Path.cwd() / path
    base = dict(DEFAULT_IC_WEIGHTS)
    if path.is_file():
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for k, v in raw.items():
                    if not isinstance(k, str) or k.startswith("_"):
                        continue
                    if isinstance(v, (int, float)):
                        fk = k.strip()
                        fv = float(v)
                        if fk and fv >= 0:
                            base[fk] = fv
            logger.info("已載入 IC 權重覆寫：%s（%d 鍵）", path, len(base))
        except Exception as e:
            logger.warning("讀取 IC 權重檔失敗，使用內建預設：%s", e)
    return base


# --- factor_xsection ---


def zscore_by_code(
    raw_by_code: Dict[str, Dict[str, float]],
) -> Dict[str, Dict[str, float]]:
    codes = list(raw_by_code.keys())
    if not codes:
        return {}

    all_keys: set[str] = set()
    for d in raw_by_code.values():
        all_keys.update(d.keys())

    z_out: Dict[str, Dict[str, float]] = {c: {} for c in codes}

    for key in all_keys:
        vals: list[tuple[str, float]] = []
        for c in codes:
            if key in raw_by_code[c]:
                v = raw_by_code[c][key]
                if isinstance(v, (int, float)) and math.isfinite(v):
                    vals.append((c, float(v)))
        n = len(vals)
        if n < 3:
            continue
        xs = [v for _, v in vals]
        mean = sum(xs) / n
        var = sum((x - mean) ** 2 for x in xs) / max(n - 1, 1)
        std = math.sqrt(var)
        if std < 1e-12:
            continue
        for c, v in vals:
            z_out[c][key] = (v - mean) / std

    return z_out


def combo_z_and_tech_75(
    z: Dict[str, float],
    weights: Dict[str, float],
) -> Tuple[float, float]:
    active = {k: weights[k] for k in weights if weights[k] > 0 and k in z}
    if not active:
        return 0.0, 37.5
    s = sum(active.values())
    wn = {k: active[k] / s for k in active}
    combo = sum(wn[k] * z[k] for k in wn)
    tech = float(max(0.0, min(75.0, 37.5 + 15.0 * combo)))
    return combo, tech


# --- factor_zoo ---


def compute_raw_factors(df: pd.DataFrame) -> Dict[str, float]:
    if df is None or len(df) < 65:
        return {}

    lat = df.iloc[-1]
    prv = df.iloc[-2]
    close = df["Close"].astype(float)
    c = float(lat["Close"])
    if c <= 0 or not math.isfinite(c):
        return {}

    def _mom(n: int) -> float:
        if len(close) <= n:
            return float("nan")
        p = float(close.iloc[-1 - n])
        if p <= 0:
            return float("nan")
        return (c / p) - 1.0

    rsi = float(lat["RSI"])
    hist = float(lat["Hist"])
    hist_p = float(prv["Hist"])
    vma5 = float(lat["VOL_MA5"])
    vma20 = float(lat["VOL_MA20"])
    vol = float(lat["Volume"])
    ma5 = float(lat["MA5"])
    ma20 = float(lat["MA20"])
    bb_u = float(lat["BB_UP"])
    bb_l = float(lat["BB_LO"])
    k_ = float(lat["K"])
    d_ = float(lat["D"])
    obv = float(lat["OBV"])
    obv5 = float(df["OBV"].iloc[-6]) if len(df) > 6 else obv

    vol_ratio = vol / vma5 if vma5 > 0 else float("nan")
    vol_ratio_20 = vol / vma20 if vma20 > 0 else float("nan")
    bw = bb_u - bb_l
    bb_pct_b = (c - bb_l) / bw if bw > 1e-12 else 0.5

    raw: Dict[str, float] = {
        "mom_5d": _mom(5),
        "mom_10d": _mom(10),
        "mom_20d": _mom(20),
        "mom_60d": _mom(60),
        "macd_hist_n": hist / c,
        "rsi_mean_rev": 50.0 - rsi,
        "vol_ratio": vol_ratio,
        "vol_ratio_20": vol_ratio_20,
        "bb_pct_b": float(bb_pct_b),
        "kd_diff": k_ - d_,
        "ma5_ma20_spread": (ma5 - ma20) / c,
        "hist_delta": hist - hist_p,
        "ret_1d": c / float(prv["Close"]) - 1.0 if float(prv["Close"]) > 0 else float("nan"),
        "obv_slope": (obv - obv5) / (abs(obv5) + 1.0),
    }
    out: Dict[str, float] = {}
    for k, v in raw.items():
        if v is None or not isinstance(v, (int, float)):
            continue
        if not math.isfinite(v):
            continue
        out[k] = float(v)
    return out


# ─── position_sizer.py ───


import math
from typing import Any, Dict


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


# ─── processing_layer.py ───


import logging
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd

from config import Config
from layer.l1_data import QuoteBundle
from layer.l2_intel import FundamentalData, is_tw_etf
from layer.l1_data import resolve_names_for_ticker

logger = logging.getLogger(__name__)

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


def build_indicator_frame(bundle: QuoteBundle) -> Optional[pd.DataFrame]:
    """供掃描與外部模組重用，與 analyze() 相同指標欄位。"""
    df = _indicators(bundle.ohlcv)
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


def analyze(
    cfg: Config,
    bundle: QuoteBundle,
    fd: Optional[FundamentalData] = None,
    *,
    ic_score_tech: Optional[float] = None,
    ic_factor_z: Optional[Dict[str, float]] = None,
    ic_combo_z: Optional[float] = None,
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
        extra=extra_base,
    )

# ─── scanner_layer.py ───


import json
import logging
import time
import urllib.request
from typing import Dict, List, Tuple

import pandas as pd

from config import Config
from core.tw_industry_map import industry_zh_from_code
from layer.l1_data import fetch_quote

logger = logging.getLogger(__name__)

# 上市公司基本資料（含產業別代碼）；勿用 t187ap04（為重大訊息等，非全體公司）
_TWSE_CO_LIST = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L"
# 櫃買公司基本資料（JSON）；舊版 tpex_mainboard_companies 已改回傳 HTML
_TPEX_CO_LIST = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"

# 關卡：成交量須達 20 日均量的倍率（可略調高以降低雜訊）
_GATE_VOL_RATIO = 1.15
# 通過三關卡後，五條次要條件至少命中幾條
_SECONDARY_MIN_HITS = 3
# 每檔之間暫停（秒），降低對 yfinance / 行情來源的連續請求頻率
_REQUEST_PAUSE_SEC = 0.15


def _fetch_json(url: str) -> list:
    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (compatible; StockMonitor/1.0)",
                "Accept": "application/json, text/plain, */*",
                "Accept-Language": "zh-TW,zh;q=0.9",
            },
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
        if not raw.strip():
            logger.warning("清單擷取回空內容（%s）", url)
            return []
        if raw.lstrip().startswith("<!DOCTYPE") or raw.lstrip().startswith("<html"):
            logger.warning("清單擷取回 HTML 非 JSON（%s），請檢查 API 是否變更", url)
            return []
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except Exception as e:
        logger.warning("清單擷取失敗（%s）：%s", url, e)
        return []


def _keyword_hits(keywords: Tuple[str, ...], industry_zh: str, name_short: str, name_full: str) -> bool:
    blob = f"{industry_zh}{name_short}{name_full}"
    return any(kw in blob for kw in keywords)


def _sector_pool_from_twse(keywords: Tuple[str, ...]) -> List[str]:
    companies = _fetch_json(_TWSE_CO_LIST)
    codes: List[str] = []
    for co in companies:
        code = str(co.get("公司代號") or co.get("stockCode") or "").strip()
        if not code or not code.isdigit():
            continue
        ind_code = co.get("產業別")
        industry_zh = industry_zh_from_code(ind_code) if ind_code is not None else ""
        short_n = str(co.get("公司簡稱") or "")
        full_n = str(co.get("公司名稱") or "")
        if _keyword_hits(keywords, industry_zh, short_n, full_n):
            codes.append(code)
    logger.info(
        "TWSE 產業篩選（%s）：找到 %d 檔",
        ",".join(keywords),
        len(codes),
    )
    return codes


def _sector_pool_from_tpex(keywords: Tuple[str, ...]) -> List[str]:
    companies = _fetch_json(_TPEX_CO_LIST)
    codes: List[str] = []
    for co in companies:
        code = str(co.get("SecuritiesCompanyCode") or co.get("stockCode") or "").strip()
        if not code or not code.isdigit():
            continue
        ind_code = co.get("SecuritiesIndustryCode")
        industry_zh = industry_zh_from_code(ind_code) if ind_code is not None else ""
        industry_zh = industry_zh or str(co.get("Industry") or "")
        short_n = str(co.get("CompanyAbbreviation") or co.get("Symbol") or "")
        full_n = str(co.get("CompanyName") or "")
        if _keyword_hits(keywords, industry_zh, short_n, full_n):
            codes.append(code)
    logger.info(
        "TPEx 產業篩選（%s）：找到 %d 檔",
        ",".join(keywords),
        len(codes),
    )
    return codes


def build_sector_pool(cfg: Config) -> List[str]:
    manual = list(cfg.market_scan_pool)
    if not cfg.sector_keywords:
        if not manual:
            logger.warning(
                "市場掃描母體為空：請在 .env 設定 SECTOR_KEYWORDS（須為中文，比對證交所「產業別」"
                " 欄位之子字串，例如：半導體、光電、電腦及週邊設備）或 MARKET_SCAN（手動代號），"
                "否則掃描命中永遠為 0。"
            )
        else:
            logger.info("未設定 SECTOR_KEYWORDS，僅使用 MARKET_SCAN 共 %d 檔", len(manual))
        return manual

    twse = _sector_pool_from_twse(cfg.sector_keywords)
    tpex = _sector_pool_from_tpex(cfg.sector_keywords)
    combined = list(dict.fromkeys(twse + tpex + manual))
    logger.info("掃描母體合計（含 MARKET_SCAN）：%d 檔", len(combined))
    return combined


def _hard_gate(lat: pd.Series) -> bool:
    ma5 = float(lat.get("MA5", 0) or 0)
    ma20 = float(lat.get("MA20", 0) or 0)
    ma60 = float(lat.get("MA60", 0) or 0)
    close = float(lat.get("Close", 0) or 0)
    vol20 = float(lat.get("VOL_MA20", 0) or 0)
    v = float(lat.get("Volume", 0) or 0)
    if ma5 <= ma20 or ma20 <= ma60:
        return False
    if close <= ma20:
        return False
    if vol20 <= 0 or (v / vol20) < _GATE_VOL_RATIO:
        return False
    return True


def _scan_score(lat: pd.Series, prv: pd.Series) -> Tuple[int, List[str]]:
    hits: List[str] = []

    vol20 = float(lat.get("VOL_MA20", 0) or 0)
    v = float(lat.get("Volume", 0) or 0)
    if vol20 > 0 and v / vol20 > 1.5:
        hits.append("20日量比>1.5")

    if float(lat.get("Close", 0) or 0) > float(lat.get("MA20", 0) or 0):
        hits.append("收盤>月線")

    if float(lat.get("RSI", 0) or 0) > 50.0:
        hits.append("RSI>50")

    k0 = float(prv.get("K", 50) or 50)
    d0 = float(prv.get("D", 50) or 50)
    k1 = float(lat.get("K", 50) or 50)
    d1 = float(lat.get("D", 50) or 50)
    if k0 <= d0 and k1 > d1:
        hits.append("KD黃金交叉")

    if float(lat.get("MA5", 0) or 0) > float(lat.get("MA20", 0) or 0):
        hits.append("MA5>MA20")

    return len(hits), hits


def scan_market_candidates(cfg: Config) -> List[str]:
    """
    兩階段掃描（粗篩→精篩），與 layer.two_stage_scan 同源。
    回傳代號清單（長度 ≤ scan_top_n），供僅需代號的指令使用。
    """

    cands = run_two_stage_scan(cfg)
    return candidates_to_codes(cands)


# ─── two_stage_scan.py ───


import json
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import pandas as pd

from config import Config
from layer.l1_data import fetch_quote
from layer.l2_intel import (
    FundamentalData,
    fetch_bwibbu_all_index,
    fetch_fundamental,
    is_tw_etf,
)
from layer.l1_data import insert_scan_history_for_candidates

logger = logging.getLogger(__name__)


@dataclass
class ScanCandidate:
    code: str
    ticker: str
    name: str
    stage_a_pass: bool
    stage_a_reasons: List[str] = field(default_factory=list)
    stage_b_score: float = 0.0
    stage_b_notes: List[str] = field(default_factory=list)
    q: Optional[QuantResult] = None
    q_stage_a: Optional[QuantResult] = None


def _stage_a_pass(cfg: Config, q: QuantResult) -> tuple[bool, List[str]]:
    """RSI>75 直接不進 Stage B（避免追高）。"""
    reasons: List[str] = []
    if q.rsi > 75:
        return False, ["RSI>75排除"]

    ok_score_vol = q.score >= cfg.stage_a_min_score and q.vol_ratio >= cfg.stage_a_min_vol_ratio
    if ok_score_vol:
        reasons.append(f"分數≥{cfg.stage_a_min_score}且量比≥{cfg.stage_a_min_vol_ratio}")

    ok_pattern = "四海遊龍" in q.signals and "量價齊揚" in q.signals
    if ok_pattern:
        reasons.append("四海遊龍+量價齊揚")

    if getattr(cfg, "factor_ic_scoring_enabled", False):
        fc = q.extra.get("factor_ic") if isinstance(q.extra, dict) else None
        if isinstance(fc, dict):
            combo = float(fc.get("combo_z") or 0)
            if combo >= 0.12 and q.vol_ratio >= cfg.stage_a_min_vol_ratio * 0.85:
                ok_pattern = True
                reasons.append(f"因子組合z≥0.12（{combo:+.2f}）")

    ok_rsi_band = 50.0 <= q.rsi <= 70.0
    if ok_rsi_band:
        reasons.append("RSI50~70")

    return (ok_score_vol or ok_pattern or ok_rsi_band), reasons


def _ma60_rising(df: pd.DataFrame) -> bool:
    if len(df) < 10:
        return False
    m60_now = float(df["MA60"].iloc[-1])
    m60_prev = float(df["MA60"].iloc[-6])
    return m60_now > m60_prev


def _stage_b_adjust(
    cfg: Config,
    q: QuantResult,
    fd: Optional[FundamentalData],
    df: pd.DataFrame,
) -> tuple[float, List[str]]:
    s = float(q.score)
    notes: List[str] = []

    if _ma60_rising(df):
        s += cfg.stage_b_ma60_bonus
        notes.append("MA60上升+")
    else:
        s -= cfg.stage_b_ma60_penalty
        notes.append("MA60未上揚-")

    try:
        wh = float(q.extra.get("week52_high") or 0)
        if wh > 0 and q.price / wh >= cfg.stage_b_near_52w_ratio:
            s -= cfg.stage_b_near_52w_penalty
            notes.append("近52週高追價風險-")
    except (TypeError, ValueError, ZeroDivisionError):
        pass

    if fd and not is_tw_etf(q.ticker):
        pe = fd.pe_trailing
        if pe is not None:
            if pe >= cfg.stage_b_pe_extreme:
                s -= cfg.stage_b_pe_extreme_penalty
                notes.append(f"PE≥{cfg.stage_b_pe_extreme}-")
            elif pe > cfg.stage_b_pe_high:
                s -= cfg.stage_b_pe_high_penalty
                notes.append(f"PE>{cfg.stage_b_pe_high}-")
        eps = fd.eps_trailing
        if eps is not None and eps < 0:
            s -= cfg.stage_b_eps_negative_penalty
            notes.append("EPS_TTM負-")

    return s, notes


def _stage_a_worker(cfg: Config, code: str) -> Optional[Dict[str, Any]]:
    try:
        bundle = fetch_quote(cfg, code)
        if bundle is None:
            return None
        df0 = build_indicator_frame(bundle)
        if df0 is None:
            return None
        q_a = analyze(cfg, bundle, None)
        if q_a is None:
            return None
        ok, rs = _stage_a_pass(cfg, q_a)
        if not ok:
            return None
        return {
            "code": code,
            "bundle": bundle,
            "df0": df0,
            "q_a": q_a,
            "reasons": rs,
        }
    except Exception:
        logger.exception("Stage A 失敗：%s", code)
        return None


def _stage_a_fetch_raw_only(cfg: Config, code: str) -> Optional[Dict[str, Any]]:
    """僅擷取行情與原始因子（供截面 Z）；不做規則技術分。"""
    try:
        bundle = fetch_quote(cfg, code)
        if bundle is None:
            return None
        df0 = build_indicator_frame(bundle)
        if df0 is None:
            return None
        raw = compute_raw_factors(df0)
        if not raw:
            return None
        return {"code": code, "bundle": bundle, "df0": df0, "raw_factors": raw}
    except Exception:
        logger.exception("Stage A(IC) 擷取失敗：%s", code)
        return None


def _stage_b_worker(
    cfg: Config,
    item: Dict[str, Any],
    twse_by_code: Dict[str, dict],
) -> Optional[ScanCandidate]:
    code = item["code"]
    bundle = item["bundle"]
    df0 = item["df0"]
    q_a = item["q_a"]
    rs = item["reasons"]
    try:
        row = twse_by_code.get(code) if twse_by_code else None
        fd = None
        try:
            fd = fetch_fundamental(cfg, bundle.ticker, twse_row=row)
        except Exception:
            logger.warning("Stage B 基本面擷取失敗：%s", bundle.ticker, exc_info=False)

        if getattr(cfg, "factor_ic_scoring_enabled", False):
            fi = (q_a.extra or {}).get("factor_ic") if isinstance(q_a.extra, dict) else None
            if isinstance(fi, dict) and fi.get("tech_raw_75") is not None:
                zd = fi.get("z")
                q_b = analyze(
                    cfg,
                    bundle,
                    fd,
                    ic_score_tech=float(fi["tech_raw_75"]),
                    ic_factor_z=zd if isinstance(zd, dict) else None,
                    ic_combo_z=fi.get("combo_z"),
                )
            else:
                q_b = analyze(cfg, bundle, fd)
        else:
            q_b = analyze(cfg, bundle, fd)
        if q_b is None:
            return None

        adj, notes_b = _stage_b_adjust(cfg, q_b, fd, df0)
        name = q_b.name_zh or q_b.name
        return ScanCandidate(
            code=code,
            ticker=q_b.ticker,
            name=name,
            stage_a_pass=True,
            stage_a_reasons=rs,
            stage_b_score=adj,
            stage_b_notes=notes_b,
            q=q_b,
            q_stage_a=q_a,
        )
    except Exception:
        logger.exception("Stage B 失敗：%s", code)
        return None


def _run_stage_a_factor_ic(cfg: Config, pool: List[str], n_a: int) -> List[Dict[str, Any]]:
    collected: List[Dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=n_a) as ex:
        futs = [ex.submit(_stage_a_fetch_raw_only, cfg, code) for code in pool]
        for fut in as_completed(futs):
            r = fut.result()
            if r is not None:
                collected.append(r)

    raw_by = {x["code"]: x["raw_factors"] for x in collected}
    z_by = zscore_by_code(raw_by)
    weights = load_ic_weights(cfg)
    stage_a_hits_raw: List[Dict[str, Any]] = []
    for x in collected:
        code = x["code"]
        z = z_by.get(code, {})
        combo, tech75 = combo_z_and_tech_75(z, weights)
        q_a = analyze(
            cfg,
            x["bundle"],
            None,
            ic_score_tech=tech75,
            ic_factor_z=z,
            ic_combo_z=combo,
        )
        if q_a is None:
            continue
        ok, rs = _stage_a_pass(cfg, q_a)
        if not ok:
            continue
        stage_a_hits_raw.append(
            {
                "code": code,
                "bundle": x["bundle"],
                "df0": x["df0"],
                "q_a": q_a,
                "reasons": rs,
            }
        )
    return stage_a_hits_raw


def run_two_stage_scan(cfg: Config) -> List[ScanCandidate]:
    pool = build_sector_pool(cfg)
    if not pool:
        return []

    n_a = max(1, min(cfg.scan_stage_a_workers, 64))
    n_b = max(1, min(cfg.scan_stage_b_workers, 32))

    if getattr(cfg, "factor_ic_scoring_enabled", False):
        logger.info("兩階段掃描：Factor Zoo + 截面 Z + IC 權重（技術分）")
        stage_a_hits_raw = _run_stage_a_factor_ic(cfg, pool, n_a)
    else:
        stage_a_hits_raw = []
        with ThreadPoolExecutor(max_workers=n_a) as ex:
            futs = [ex.submit(_stage_a_worker, cfg, code) for code in pool]
            for fut in as_completed(futs):
                r = fut.result()
                if r is not None:
                    stage_a_hits_raw.append(r)

    logger.info("Stage A 完成：母體 %d → 命中 %d（%d workers）", len(pool), len(stage_a_hits_raw), n_a)

    twse_by_code = fetch_bwibbu_all_index()

    stage_a_hits: List[ScanCandidate] = []
    with ThreadPoolExecutor(max_workers=n_b) as ex:
        futs = [ex.submit(_stage_b_worker, cfg, item, twse_by_code) for item in stage_a_hits_raw]
        for fut in as_completed(futs):
            c = fut.result()
            if c is not None:
                stage_a_hits.append(c)

    stage_a_hits.sort(key=lambda x: -x.stage_b_score)
    top = stage_a_hits[: cfg.scan_top_n]
    logger.info(
        "兩階段掃描：A 命中 %d → B 完成 %d → 取前 %d 名（B workers=%d）",
        len(stage_a_hits_raw),
        len(stage_a_hits),
        len(top),
        n_b,
    )
    return top


def write_candidates_jsonl(cfg: Config, candidates: List[ScanCandidate]) -> Path:
    root = Path(cfg.analysis_output_dir)
    root.mkdir(parents=True, exist_ok=True)
    path = root / "candidates.jsonl"
    stamp = datetime.now(timezone.utc).isoformat()
    lines: List[str] = []
    for i, c in enumerate(candidates, start=1):
        if c.q is None:
            continue
        q = c.q
        rec = {
            "saved_at": stamp,
            "rank": i,
            "code": c.code,
            "ticker": c.ticker,
            "name": c.name,
            "stage_b_rank_score": round(c.stage_b_score, 2),
            "total_0_100": q.score,
            "technical_0_75": q.score_tech,
            "fundamental_0_25": q.score_fund,
            "rsi": q.rsi,
            "vol_ratio": q.vol_ratio,
            "price": q.price,
            "stage_a_reasons": c.stage_a_reasons,
            "stage_b_notes": c.stage_b_notes,
            "signals": list(q.signals),
        }
        lines.append(json.dumps(rec, ensure_ascii=False, default=str))
    path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    logger.info("已寫入候選池：%s（%d 筆）", path, len(lines))
    insert_scan_history_for_candidates(cfg, candidates)
    return path


def candidates_to_codes(candidates: List[ScanCandidate]) -> List[str]:
    return [c.code for c in candidates if c.q is not None]

from __future__ import annotations

from typing import FrozenSet, Literal

import ollama

from config import Config
from fundamental_layer import is_tw_etf
from processing_layer import QuantResult

AnalysisMode = Literal["watchlist", "portfolio"]


# ── 共用輔助 ──────────────────────────────────────────────────────────
def _pct(v) -> str:
    return f"{v*100:.1f}%" if v is not None else "資訊不足"

def _val(v, fmt=".2f") -> str:
    return format(v, fmt) if v is not None else "資訊不足"

def _rr(q: QuantResult) -> float:
    diff = q.price - q.stop_loss
    return round((q.target_price - q.price) / diff, 2) if diff > 0 else 0.0

def _tech_block(q: QuantResult) -> str:
    e = q.extra
    bull = q.price > e["ma5"] > e["ma20"] > e["ma60"]
    return f"""━━ 技術面 ━━
均線：MA5={e['ma5']:.2f}  MA20={e['ma20']:.2f}  MA60={e['ma60']:.2f}
{"▲ 三線多頭排列" if bull else "▽ 均線未多頭排列"}
RSI(14)：{q.rsi:.1f}　MACD Hist：{e['macd_hist']:+.4f}　KD：K={e['kd_k']:.1f}/D={e['kd_d']:.1f}
布林通道：{e['bb_lo']:.2f} ～ {e['bb_up']:.2f}
量比：{q.vol_ratio:.2f}x　OBV：{e['obv_trend']}　52週高：{e['week52_high']:.2f}"""

def _fund_block(q: QuantResult) -> str:
    if is_tw_etf(q.ticker):
        return f"""━━ 基本面（ETF）━━
此標的為 ETF，無單一公司本益比、EPS、ROE；請勿以個股估值框架解讀。
殖利率（參考）：{_pct(q.dividend_yield)}
說明：評分已依 ETF 邏輯處理，請著重追蹤誤差、流動性與配息政策（若有）。"""
    pe_str  = f"{q.pe:.1f}倍" if q.pe else "資訊不足"
    pb_str  = f"{q.pb:.2f}倍" if q.pb else "資訊不足"
    eps_str = f"{_val(q.eps)} 元（YoY {_pct(q.eps_growth)}）"
    analyst = (
        f"目標價 {q.analyst_target:.1f}（{q.analyst_rating}）"
        if q.analyst_target else "無資料"
    )
    return f"""━━ 基本面 ━━
本益比：{pe_str}　股價淨值比：{pb_str}
EPS：{eps_str}
殖利率：{_pct(q.dividend_yield)}　ROE：{_pct(q.roe)}
分析師共識：{analyst}"""

def _risk_block(q: QuantResult) -> str:
    return f"""━━ 風險參數 ━━
ATR(14)：{q.atr:.2f}　停損：{q.stop_loss:.2f}　目標：{q.target_price:.2f}　風報比 1:{_rr(q):.1f}"""

def _header(q: QuantResult) -> str:
    score_bd = f"技術面 {q.score_tech:.0f}/75 + 基本面 {q.score_fund:.0f}/25"
    return f"""━━ 標的 ━━
{q.name}（{q.ticker}）　現價：{q.price:.2f}
綜合評分：{q.score:.0f}/100（{score_bd}）
觸發信號：{"、".join(q.signals) if q.signals else "無明顯信號"}"""

_SYSTEM = (
    "你是一位資深台股量化分析師，擅長技術面與基本面整合判讀。\n"
    "以下所有數值皆由系統計算完成，請勿自行運算或修改數字。\n"
    "未提供的資訊直接回答「資訊不足」，絕對不可捏造。\n"
    "語氣專業客觀，不使用感嘆號，不做情緒性描述。\n"
)

def _output_rule(q: QuantResult) -> str:
    return (
        "請用繁體中文回答，分為【技術面】、【基本面】、【操作建議】三點，"
        "總字數控制在 350 字以內，不說廢話。\n"
        f"開頭第一句須點名標的名稱與代號：「{q.name}」（{q.ticker}），勿只寫數字代碼。\n"
    )


# ── 策略一：選股關注（進場評估）────────────────────────────────────
def build_watchlist_prompt(q: QuantResult) -> str:
    return f"""{_SYSTEM}
{_output_rule(q)}
【任務】我正在評估是否進場；操作建議請對應進場時機與停損 {q.stop_loss:.2f}、目標 {q.target_price:.2f}。

{_header(q)}

{_tech_block(q)}

{_fund_block(q)}

{_risk_block(q)}
"""


# ── 策略二：持倉管理（續持／加碼／減碼／出場）───────────────────
def build_portfolio_prompt(q: QuantResult) -> str:
    # 計算持倉強度訊號
    e = q.extra
    above_stop  = q.price > q.stop_loss
    ma_intact   = q.price > e["ma20"]
    obv_up      = e["obv_trend"] == "上升"
    vol_shrink  = q.vol_ratio < 0.8
    near_target = q.price >= q.target_price * 0.95

    hold_signals = []
    exit_signals = []
    if above_stop and ma_intact and obv_up:
        hold_signals.append("停損未觸及，MA20 支撐完好，OBV 持續上升")
    if near_target:
        exit_signals.append(f"價格已接近目標價 {q.target_price:.2f}（{(q.price/q.target_price*100):.0f}%），考慮分批獲利了結")
    if vol_shrink and not obv_up:
        exit_signals.append("量縮且 OBV 下降，可能出現出貨跡象")
    if q.rsi > 75:
        exit_signals.append(f"RSI={q.rsi:.1f} 進入超買區，短期回調風險提高")
    if not is_tw_etf(q.ticker) and q.eps_growth is not None and q.eps_growth < -0.05:
        exit_signals.append(f"EPS 年增率 {_pct(q.eps_growth)} 轉負，基本面出現惡化")

    hold_str = "\n".join(f"  ✓ {s}" for s in hold_signals) or "  （無明顯正向信號）"
    exit_str = "\n".join(f"  ✗ {s}" for s in exit_signals) or "  （無明顯出場壓力）"

    return f"""{_SYSTEM}
{_output_rule(q)}
【任務】我目前持有此部位；操作建議請對應續持、加碼、減碼或出場，並參考停損 {q.stop_loss:.2f}、目標 {q.target_price:.2f}、ATR {q.atr:.2f}。

{_header(q)}

{_tech_block(q)}

{_fund_block(q)}

{_risk_block(q)}

━━ 持倉強度評估 ━━
支撐信號（續持依據）：
{hold_str}
出場壓力信號：
{exit_str}
"""


def build_dual_role_prompt(q: QuantResult) -> str:
    e = q.extra
    above_stop = q.price > q.stop_loss
    ma_intact = q.price > e["ma20"]
    obv_up = e["obv_trend"] == "上升"
    vol_shrink = q.vol_ratio < 0.8
    near_target = q.price >= q.target_price * 0.95
    hold_signals: list[str] = []
    exit_signals: list[str] = []
    if above_stop and ma_intact and obv_up:
        hold_signals.append("停損未觸及，MA20 支撐完好，OBV 持續上升")
    if near_target:
        exit_signals.append(
            f"價格已接近目標價 {q.target_price:.2f}（{(q.price/q.target_price*100):.0f}%），考慮分批獲利了結"
        )
    if vol_shrink and not obv_up:
        exit_signals.append("量縮且 OBV 下降，可能出現出貨跡象")
    if q.rsi > 75:
        exit_signals.append(f"RSI={q.rsi:.1f} 進入超買區，短期回調風險提高")
    if not is_tw_etf(q.ticker) and q.eps_growth is not None and q.eps_growth < -0.05:
        exit_signals.append(f"EPS 年增率 {_pct(q.eps_growth)} 轉負，基本面出現惡化")
    hold_str = "\n".join(f"  ✓ {s}" for s in hold_signals) or "  （無明顯正向信號）"
    exit_str = "\n".join(f"  ✗ {s}" for s in exit_signals) or "  （無明顯出場壓力）"

    return f"""{_SYSTEM}
{_output_rule(q)}
【任務】此標的同時在「關注」與「持倉」清單：請綜合評估加碼／續持／減碼／出場與未持有者是否適合進場；操作建議須涵蓋兩種身分。

{_header(q)}

{_tech_block(q)}

{_fund_block(q)}

{_risk_block(q)}

━━ 持倉強度（參考）━━
支撐信號：
{hold_str}
出場壓力：
{exit_str}
"""


# ── 公開介面 ────────────────────────────────────────────────────────
def generate_analysis(
    cfg: Config,
    q: QuantResult,
    modes: FrozenSet[AnalysisMode] | None = None,
    mode: AnalysisMode | None = None,
) -> str:
    if modes is not None:
        ms = modes
    elif mode is not None:
        ms = frozenset({mode})
    else:
        ms = frozenset({"watchlist"})

    if ms == frozenset({"watchlist", "portfolio"}):
        prompt = build_dual_role_prompt(q)
    elif "portfolio" in ms:
        prompt = build_portfolio_prompt(q)
    else:
        prompt = build_watchlist_prompt(q)
    client = ollama.Client(host=cfg.ollama_host)
    resp = client.generate(
        model=cfg.ollama_model,
        prompt=prompt,
        options={"temperature": 0.3},
    )
    return (resp.get("response") or "").strip()

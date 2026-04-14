"""
AI 分析層：以「交易卡片」結構輸出，利於解析；輸入為擴充後 decision_payload。
"""
from __future__ import annotations

import json
from typing import FrozenSet, List, Optional

import ollama

from config import Config
from core.analysis_types import AnalysisMode
from core.decision_payload import build_decision_payload
from .chip_layer import ChipData
from .fundamental_layer import FundamentalData
from .market_context_layer import fetch_market_context
from .news_layer import NewsItem
from .processing_layer import QuantResult


_SYSTEM = """\
你是台股「交易員」決策者，不是數據朗讀員。

輸入 JSON 含：產業欄位、技術相對均線位置、財務欄位（若有）、大盤／費半／NASDAQ 參考、新聞標題、籌碼摘要。
你必須綜合推理，不得逐欄抄寫數字，不得寫成作文。

硬性失敗條件：
- 若輸出不是下列「交易卡片」區塊格式（含第一行 DECISION）
- 若只重述 JSON 而無「為何此刻買賣／觀望」
"""


_TRADING_CARD = """\
━━ 必須逐字遵守輸出格式（繁體中文；可解析）━━

DECISION: buy 或 hold 或 sell（小寫英文，三選一）
CONFIDENCE: 0～100 的整數

NAME: {name_line}
TYPE: stock 或 etf（小寫）
TIMEFRAME: swing 或 long（需呼應 investor_preferences.timeframe_hint，可簡述理由）

KEY_REASON:
- （技術與均線位置一句，禁抄數字表）
- （基本面或 ETF 特性一句）
- （籌碼或新聞或事件一句，若完全無則寫「無額外事件」）

RISK:
- （最大風險一）
- （次要風險一）

PLAN:
Entry: （進場／加碼邏輯一句，非價位複讀）
Stop: （停損邏輯，可參考 risk.suggested_stop={stop:.2f}）
TakeProfit: （目標邏輯，可參考 risk.suggested_target={target:.2f}）
PositionSize: （建議部位語意：輕倉/標準/重倉 或 觀望）

禁止：條列 RSI/PE 數值、與決策無關的長篇背景。
"""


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
    code = q.ticker.split(".")[0]
    zh = q.name_zh or ""
    name_line = f"{zh} {code}".strip() if zh else f"{q.name} {code}".strip()

    card = _TRADING_CARD.format(
        name_line=name_line,
        stop=q.stop_loss,
        target=q.target_price,
    )

    parts = [
        _SYSTEM.strip(),
        f"【情境】{_task_line(modes, from_market_scan)}",
        card,
        "【結構化資料 JSON】（推理用；禁止照抄成報告）",
        json.dumps(payload, ensure_ascii=False, indent=2),
    ]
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
) -> str:
    if modes is not None:
        ms = modes
    elif mode is not None:
        ms = frozenset({mode})
    else:
        ms = frozenset({"watchlist"})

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
    )
    client = ollama.Client(host=cfg.ollama_host)
    resp = client.generate(
        model=cfg.ollama_model,
        prompt=prompt,
        options={"temperature": 0.35, "num_predict": 1100},
    )
    return (resp.get("response") or "").strip()

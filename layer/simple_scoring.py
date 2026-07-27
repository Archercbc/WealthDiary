from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from layer.l2_intel import ChipData
from layer.market_layer import MarketState
from layer.signals_stock_layer import QuantResult


@dataclass(frozen=True)
class SimpleScore:
    total_score: int
    market_score: int
    us_score: int
    ma_score: int
    volume_score: int
    chip_score: int
    stock_type: str
    ma_label: str
    volume_label: str
    chip_label: str
    conclusion: str
    buy_hint: str
    stop_hint: str


def _float_extra(q: QuantResult, key: str) -> float:
    try:
        return float(q.extra.get(key) or 0.0)
    except (TypeError, ValueError):
        return 0.0


def _score_ma(q: QuantResult) -> tuple[int, str]:
    ma5 = _float_extra(q, "ma5")
    ma10 = _float_extra(q, "ma10")
    ma20 = _float_extra(q, "ma20")
    ma60 = _float_extra(q, "ma60")
    score = 0
    if ma5 > 0 and q.price > ma5:
        score += 5
    if ma10 > 0 and q.price > ma10:
        score += 5
    if ma20 > 0 and q.price > ma20:
        score += 8
    if ma60 > 0 and q.price > ma60:
        score += 8
    if ma5 > 0 and ma20 > 0 and ma5 > ma20:
        score += 4
    dragon = all(v > 0 for v in (ma5, ma10, ma20, ma60)) and (
        q.price > ma5 and q.price > ma10 and q.price > ma20 and q.price > ma60
    )
    if dragon and ma5 > ma20:
        label = "四海遊龍 + MA5 站上 MA20"
    elif dragon:
        label = "四海遊龍"
    elif ma20 > 0 and q.price > ma20:
        label = "站上 MA20"
    else:
        label = "均線尚未轉強"
    return score, label


def _score_volume(q: QuantResult) -> tuple[int, str]:
    ratio = float(q.vol_ratio or 0.0)
    if ratio > 1.5:
        return 15, f"量比 {ratio:.2f}"
    if ratio >= 1.2:
        return 10, f"量比 {ratio:.2f}"
    if ratio >= 1.0:
        return 5, f"量比 {ratio:.2f}"
    return 0, f"量比 {ratio:.2f}，動能不足"


def _score_chip(chip: Optional[ChipData]) -> tuple[int, str]:
    if chip is None:
        return 0, "籌碼資料暫缺"
    score = 0
    labels: list[str] = []
    if chip.foreign_net is not None and chip.foreign_net > 0:
        score += 5
        labels.append("外資買超")
    if chip.trust_net is not None and chip.trust_net > 0:
        score += 7
        labels.append("投信買超")
    if chip.total_inst_net is not None and chip.total_inst_net > 0:
        score += 3
        labels.append("三大法人合計買超")
    return score, "、".join(labels) if labels else "法人未明顯買超"


def score_simple_candidate(
    q: QuantResult,
    market: MarketState,
    chip: Optional[ChipData],
) -> SimpleScore:
    ma_score, ma_label = _score_ma(q)
    volume_score, volume_label = _score_volume(q)
    chip_score, chip_label = _score_chip(chip)
    total = (
        int(market.tw_market_score)
        + int(market.us_market_score)
        + ma_score
        + volume_score
        + chip_score
    )
    stock_type_parts = []
    if ma_score >= 22:
        stock_type_parts.append("均線轉強")
    if volume_score >= 10:
        stock_type_parts.append("放量")
    if chip_score >= 7:
        stock_type_parts.append("籌碼偏多")
    stock_type = " + ".join(stock_type_parts) if stock_type_parts else "觀察"
    conclusion = "列入明日買進觀察" if total >= 75 else (
        "列入觀察，不追高" if total >= 60 else "暫不列入優先買進"
    )
    buy_hint = "開盤不追高，等回測 MA5 / MA10" if total >= 60 else "等待站穩 MA20 並補量"
    stop_hint = "跌破 MA20" if _float_extra(q, "ma20") > 0 else f"跌破 {q.stop_loss:.2f}"
    return SimpleScore(
        total_score=max(0, min(100, total)),
        market_score=int(market.tw_market_score),
        us_score=int(market.us_market_score),
        ma_score=ma_score,
        volume_score=volume_score,
        chip_score=chip_score,
        stock_type=stock_type,
        ma_label=ma_label,
        volume_label=volume_label,
        chip_label=chip_label,
        conclusion=conclusion,
        buy_hint=buy_hint,
        stop_hint=stop_hint,
    )


def format_simple_candidate(
    rank: int,
    q: QuantResult,
    market: MarketState,
    simple: SimpleScore,
) -> str:
    code = q.ticker.split(".")[0]
    name = q.name_zh or q.name or code
    return (
        f"【今日候選 #{rank}】{code} {name}\n"
        f"總分：{simple.total_score} / 100\n"
        f"類型：{simple.stock_type}\n\n"
        f"大盤：{market.tw_status}\n"
        f"美股：{market.us_status}\n"
        f"均線：{simple.ma_label}\n"
        f"量能：{simple.volume_label}\n"
        f"籌碼：{simple.chip_label}\n\n"
        f"結論：{simple.conclusion}\n"
        f"買法：{simple.buy_hint}\n"
        f"停損：{simple.stop_hint}"
    )

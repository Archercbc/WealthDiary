"""ETF 持股異動訊號層：比較相鄰兩日持股差異，產生經理人訊號並格式化 Telegram 推播。"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from layer.etf_portfolio import (
    FUND_CODE_NAMES,
    get_all_record_dates,
    get_latest_two_dates,
    load_etf_holdings_by_date,
    refresh_etf_holdings,
)

logger = logging.getLogger(__name__)

# 加碼/減碼的「顯著」門檻（百分點）；低於此值視為誤差不通報
_WEIGHT_CHANGE_THRESHOLD = 0.10   # 0.10% 以上才算有意義的異動


@dataclass
class HoldingItem:
    code: str
    name: str
    shares: int
    weight_pct: float
    weight_delta: float = 0.0          # 今日 - 昨日（正=加碼，負=減碼）
    signal_type: str = ""              # new_entry / increased / decreased / removed / unchanged


@dataclass
class HoldingDelta:
    fund_code: str
    fund_name: str
    today_date: str
    prev_date: str
    new_entries: List[HoldingItem] = field(default_factory=list)
    removed: List[HoldingItem] = field(default_factory=list)
    weight_increased: List[HoldingItem] = field(default_factory=list)
    weight_decreased: List[HoldingItem] = field(default_factory=list)
    unchanged: List[HoldingItem] = field(default_factory=list)

    @property
    def has_changes(self) -> bool:
        return bool(self.new_entries or self.removed or self.weight_increased or self.weight_decreased)


def _holdings_to_map(holdings: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    return {str(h["code"]): h for h in holdings}


def compute_holdings_delta(cfg: Any, fund_code: str) -> Optional[HoldingDelta]:
    """
    比較最近兩筆不同 record_date 的持股，產生 HoldingDelta。
    若資料不足兩筆（首次建倉）→ 回傳 None。
    """
    today_date, prev_date = get_latest_two_dates(cfg, fund_code)
    if not today_date:
        logger.info("ETF %s 尚無歷史資料，略過 delta 計算", fund_code)
        return None
    if not prev_date:
        logger.info("ETF %s 只有一筆記錄（%s），下次才能計算 delta", fund_code, today_date)
        return None

    today_holdings = load_etf_holdings_by_date(cfg, fund_code, today_date)
    prev_holdings = load_etf_holdings_by_date(cfg, fund_code, prev_date)

    today_map = _holdings_to_map(today_holdings)
    prev_map = _holdings_to_map(prev_holdings)
    fund_name = FUND_CODE_NAMES.get(fund_code, fund_code)

    delta = HoldingDelta(
        fund_code=fund_code,
        fund_name=fund_name,
        today_date=today_date,
        prev_date=prev_date,
    )

    # 今日持股中分類
    for code, h in today_map.items():
        item = HoldingItem(
            code=code,
            name=h.get("name", code),
            shares=int(h.get("shares", 0)),
            weight_pct=float(h.get("weight_pct", 0.0)),
        )
        if code not in prev_map:
            item.signal_type = "new_entry"
            item.weight_delta = item.weight_pct
            delta.new_entries.append(item)
        else:
            prev_w = float(prev_map[code].get("weight_pct", 0.0))
            item.weight_delta = round(item.weight_pct - prev_w, 4)
            if item.weight_delta >= _WEIGHT_CHANGE_THRESHOLD:
                item.signal_type = "increased"
                delta.weight_increased.append(item)
            elif item.weight_delta <= -_WEIGHT_CHANGE_THRESHOLD:
                item.signal_type = "decreased"
                delta.weight_decreased.append(item)
            else:
                item.signal_type = "unchanged"
                delta.unchanged.append(item)

    # 前日有今日沒有 → 移除
    for code, h in prev_map.items():
        if code not in today_map:
            item = HoldingItem(
                code=code,
                name=h.get("name", code),
                shares=0,
                weight_pct=0.0,
                weight_delta=-float(h.get("weight_pct", 0.0)),
                signal_type="removed",
            )
            delta.removed.append(item)

    # 依 weight_delta 絕對值排序
    delta.new_entries.sort(key=lambda x: -x.weight_pct)
    delta.removed.sort(key=lambda x: x.weight_delta)
    delta.weight_increased.sort(key=lambda x: -x.weight_delta)
    delta.weight_decreased.sort(key=lambda x: x.weight_delta)

    logger.info(
        "ETF delta（%s）：新增 %d、移除 %d、加碼 %d、減碼 %d",
        fund_code,
        len(delta.new_entries), len(delta.removed),
        len(delta.weight_increased), len(delta.weight_decreased),
    )
    return delta


def get_etf_buy_signals(cfg: Any, fund_code: str) -> List[Dict[str, Any]]:
    """
    產生「值得關注的買入訊號」（供掃描加分 / AI prompt 附加）：
      - new_entry：從 0 → 有持股（建倉）
      - increased：加碼 weight_delta >= 閾值
    也計算「連續加碼天數」（需歷史資料 ≥ 3 筆）。
    回傳 [{'code', 'name', 'signal_type', 'weight_pct', 'weight_delta', 'consecutive_days'}]
    """
    delta = compute_holdings_delta(cfg, fund_code)
    if delta is None:
        return []

    signals = []

    def _consecutive_days(code: str) -> int:
        """計算該代號連續 N 筆記錄皆為 increased 或 new_entry 的天數。"""
        dates = get_all_record_dates(cfg, fund_code)
        if len(dates) < 2:
            return 1
        prev_weight = None
        count = 0
        for d in dates:  # 降序（最新→最舊）
            holdings = load_etf_holdings_by_date(cfg, fund_code, d)
            h_map = {h["code"]: h for h in holdings}
            if code not in h_map:
                break
            w = float(h_map[code]["weight_pct"])
            if prev_weight is None:
                prev_weight = w
                count = 1
                continue
            if w < prev_weight - _WEIGHT_CHANGE_THRESHOLD:
                break
            count += 1
            prev_weight = w
        return count

    for item in delta.new_entries:
        signals.append({
            "code": item.code,
            "name": item.name,
            "signal_type": "new_entry",
            "weight_pct": item.weight_pct,
            "weight_delta": item.weight_delta,
            "consecutive_days": 1,
        })

    for item in delta.weight_increased:
        consec = _consecutive_days(item.code)
        signals.append({
            "code": item.code,
            "name": item.name,
            "signal_type": "increased" if consec < 3 else "consecutive_increase",
            "weight_pct": item.weight_pct,
            "weight_delta": item.weight_delta,
            "consecutive_days": consec,
        })

    return signals


def format_delta_for_telegram(delta: HoldingDelta) -> str:
    """格式化 ETF 持股異動為 Telegram 推播文字。"""
    lines = [
        f"📊 *{delta.fund_name}* 持股異動",
        f"📅 {delta.today_date}（vs {delta.prev_date}）",
        "",
    ]

    if not delta.has_changes:
        lines.append("✅ 今日持股無顯著變動")
        return "\n".join(lines)

    if delta.new_entries:
        lines.append("🆕 *新建倉*")
        for h in delta.new_entries[:5]:
            lines.append(f"  • {h.code} {h.name}  {h.weight_pct:.2f}%")
        lines.append("")

    if delta.removed:
        lines.append("🗑 *完全移除*")
        for h in delta.removed[:5]:
            prev_w = abs(h.weight_delta)
            lines.append(f"  • {h.code} {h.name}  (前 {prev_w:.2f}%)")
        lines.append("")

    if delta.weight_increased:
        lines.append("📈 *加碼前 5*")
        for h in delta.weight_increased[:5]:
            lines.append(
                f"  • {h.code} {h.name}  {h.weight_pct:.2f}%  (↑{h.weight_delta:+.2f}%)"
            )
        lines.append("")

    if delta.weight_decreased:
        lines.append("📉 *減碼前 5*")
        for h in delta.weight_decreased[:5]:
            lines.append(
                f"  • {h.code} {h.name}  {h.weight_pct:.2f}%  ({h.weight_delta:+.2f}%)"
            )
        lines.append("")

    return "\n".join(lines)


def format_holdings_table_for_telegram(
    holdings: List[Dict[str, Any]],
    fund_code: str,
    record_date: str,
    *,
    top_n: int = 15,
) -> str:
    """格式化最新持股清單（前 N 名）為 Telegram 文字。"""
    fund_name = FUND_CODE_NAMES.get(fund_code, fund_code)
    lines = [
        f"📋 *{fund_name}* 持股清單",
        f"📅 資料日期：{record_date}",
        "",
        f"{'代號':<6} {'名稱':<10} {'權重':>6}",
        "─" * 26,
    ]
    for h in holdings[:top_n]:
        lines.append(
            f"{h['code']:<6} {h.get('name', '')[:8]:<10} {h.get('weight_pct', 0):.2f}%"
        )
    if len(holdings) > top_n:
        lines.append(f"  ...（共 {len(holdings)} 檔）")
    return "\n".join(lines)

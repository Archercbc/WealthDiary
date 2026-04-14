"""
籌碼層：擷取三大法人（外資、投信、自營商）當日買賣超資料。
來源：TWSE T86 報告（免費，無需金鑰）。

注意：
  - 上市股票（.TW）才有 TWSE T86 資料；上櫃（.TWO）請改用 TPEx API。
  - 當日資料須在收盤後約 1 小時才完整，盤中執行可能無當日資料。
  - 若當日為假日/停市，自動回退到前一交易日。
"""
from __future__ import annotations

import json
import logging
import urllib.request
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Dict, Optional

logger = logging.getLogger(__name__)

_T86_URL = (
    "https://www.twse.com.tw/rwd/zh/fund/T86"
    "?date={date}&selectType=ALLBUT0999&response=json"
)

# 當日資料快取（避免同一批股票重複打 API）
_cache: Dict[str, dict] = {}


@dataclass(frozen=True)
class ChipData:
    ticker: str
    trade_date: str
    foreign_net: Optional[float]      # 外資買賣超（張，正=買超）
    trust_net: Optional[float]        # 投信買賣超
    dealer_net: Optional[float]       # 自營商買賣超（含避險）
    total_inst_net: Optional[float]   # 三大法人合計


def _safe_int(s: str) -> Optional[float]:
    try:
        return float(s.replace(",", "").replace("+", "").strip())
    except (ValueError, AttributeError):
        return None


def _fetch_t86(trade_date: str) -> dict:
    if trade_date in _cache:
        return _cache[trade_date]
    url = _T86_URL.format(date=trade_date)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        _cache[trade_date] = data
        return data
    except Exception as e:
        logger.warning("TWSE T86 擷取失敗（%s）：%s", trade_date, e)
        return {}


def _find_row(rows: list, code: str) -> Optional[list]:
    for row in rows:
        if isinstance(row, list) and len(row) > 1 and str(row[0]).strip() == code:
            return row
    return None


def fetch_chip_data(
    ticker: str,
    trade_date: Optional[str] = None,
) -> Optional[ChipData]:
    """
    ticker 格式：'2330.TW' 或純數字 '2330'。
    trade_date：yyyymmdd，None 代表今日（自動往前找至多 5 個交易日）。
    """
    code = ticker.split(".")[0]

    # 嘗試日期序列（今日往前 5 天，跳過週末）
    base = date.fromisoformat(trade_date.replace("", "-")[:10]) if trade_date else date.today()
    candidates = []
    d = base
    while len(candidates) < 5:
        if d.weekday() < 5:  # Mon-Fri
            candidates.append(d.strftime("%Y%m%d"))
        d -= timedelta(days=1)

    for dt in candidates:
        raw = _fetch_t86(dt)
        rows = raw.get("data", [])
        if not rows:
            continue
        row = _find_row(rows, code)
        if row is None:
            continue

        # T86 欄位順序（以 TWSE 公告為準）：
        # [0]代號 [1]名稱
        # [2]外資買進 [3]外資賣出 [4]外資買賣超
        # [5]外資自營買進 [6]外資自營賣出 [7]外資自營買賣超
        # [8]投信買進 [9]投信賣出 [10]投信買賣超
        # [11]自營商(自行)買賣超 [12]自營商(避險)買賣超
        # [13]三大法人買賣超
        try:
            foreign_net = _safe_int(row[4]) if len(row) > 4 else None
            trust_net = _safe_int(row[10]) if len(row) > 10 else None
            # 自營商合計（含避險）
            d_self = _safe_int(row[11]) if len(row) > 11 else None
            d_hedge = _safe_int(row[12]) if len(row) > 12 else None
            dealer_net = (
                (d_self or 0) + (d_hedge or 0)
                if d_self is not None or d_hedge is not None
                else None
            )
            total_net = _safe_int(row[13]) if len(row) > 13 else None
        except (IndexError, TypeError):
            continue

        return ChipData(
            ticker=ticker,
            trade_date=dt,
            foreign_net=foreign_net,
            trust_net=trust_net,
            dealer_net=dealer_net,
            total_inst_net=total_net,
        )

    logger.debug("無籌碼資料（可能上櫃/停市）：%s", code)
    return None


def format_chip_for_prompt(chip: Optional[ChipData]) -> str:
    if chip is None:
        return "籌碼資料不可用（可能為上櫃股、假日或資料延遲）。"
    f_str = f"{chip.foreign_net:+,.0f} 張" if chip.foreign_net is not None else "資訊不足"
    t_str = f"{chip.trust_net:+,.0f} 張" if chip.trust_net is not None else "資訊不足"
    d_str = f"{chip.dealer_net:+,.0f} 張" if chip.dealer_net is not None else "資訊不足"
    tot_str = f"{chip.total_inst_net:+,.0f} 張" if chip.total_inst_net is not None else "資訊不足"
    return (
        f"外資：{f_str}　投信：{t_str}　自營商：{d_str}　三大法人合計：{tot_str}"
        f"　（{chip.trade_date[:4]}/{chip.trade_date[4:6]}/{chip.trade_date[6:]}）"
    )

"""
Notion 整合層：
  - 讀：從「持股 DB」取得股票代號與持倉資訊
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

from config import Config

logger = logging.getLogger(__name__)


# ── Notion 持股資料（含成本，可供 AI 計算損益）──────────────────────
@dataclass(frozen=True)
class PortfolioEntry:
    code: str               # 純數字代號，例如 "2330"
    shares: Optional[float]
    avg_cost: Optional[float]
    note: str


def _notion_client(token: str):
    try:
        from notion_client import Client  # type: ignore
        return Client(auth=token)
    except ImportError:
        logger.error("缺少 notion-client 套件，請執行：pip install notion-client")
        return None


def _plain_text(rich: list) -> str:
    return "".join(block.get("plain_text", "") for block in rich)


def _num_prop(props: dict, name: str) -> Optional[float]:
    p = props.get(name, {})
    return p.get("number") if p.get("type") == "number" else None


def _numeric_prop(props: dict, name: str) -> Optional[float]:
    """讀取 number 欄，或 formula 結果為數字時取其 number（對應 Notion 公式／計算欄）。"""
    p = props.get(name, {})
    t = p.get("type")
    if t == "number":
        v = p.get("number")
        return float(v) if v is not None else None
    if t == "formula":
        f = p.get("formula") or {}
        if f.get("type") == "number":
            v = f.get("number")
            return float(v) if v is not None else None
    return _num_prop(props, name)


def _text_prop(props: dict, name: str) -> str:
    p = props.get(name, {})
    if p.get("type") == "rich_text":
        return _plain_text(p.get("rich_text", []))
    return ""


def _title_prop(props: dict, name: str) -> str:
    p = props.get(name, {})
    if p.get("type") == "title":
        return _plain_text(p.get("title", []))
    if p.get("type") == "rich_text":
        return _plain_text(p.get("rich_text", []))
    return ""


def _data_source_id_for_database(client: Any, database_id: str) -> str:
    """Notion API 2025-09 起改為 query data source，須從 database 取出對應 id。"""
    db = client.databases.retrieve(database_id)
    refs = db.get("data_sources") or []
    if not refs:
        raise ValueError(f"資料庫 {database_id!r} 沒有 data_sources，無法查詢列資料")
    return str(refs[0]["id"])


def _query_all(client, db_id: str) -> List[Dict[str, Any]]:
    """分頁擷取 DB 全部 page，Notion 每次最多 100 筆。"""
    data_source_id = _data_source_id_for_database(client, db_id)
    pages: List[Dict[str, Any]] = []
    cursor = None
    while True:
        kwargs: Dict[str, Any] = {"page_size": 100}
        if cursor:
            kwargs["start_cursor"] = cursor
        resp = client.data_sources.query(data_source_id, **kwargs)
        pages.extend(resp.get("results", []))
        if not resp.get("has_more"):
            break
        cursor = resp.get("next_cursor")
    return pages


def read_portfolio(cfg: Config) -> Tuple[Tuple[str, ...], Dict[str, PortfolioEntry]]:
    """
    從 Notion「持股 DB」讀取持倉（欄位名可藉 .env 覆寫）。

    回傳 (codes_tuple, entries_dict)
    - codes_tuple: 供 pipeline 使用的純代號 tuple
    - entries_dict: code → PortfolioEntry（含股數／均價／備註）
    """
    if not cfg.notion_token or not cfg.notion_portfolio_db_id:
        return (), {}

    client = _notion_client(cfg.notion_token)
    if client is None:
        return (), {}

    try:
        pages = _query_all(client, cfg.notion_portfolio_db_id)
    except Exception as e:
        logger.error("Notion 持股 DB 讀取失敗：%s", e)
        return (), {}

    from layer.data_layer import normalize_tw_stock_code

    code_col = cfg.notion_portfolio_code_prop or cfg.notion_ticker_prop
    shares_col = cfg.notion_portfolio_shares_prop
    avg_col = cfg.notion_portfolio_avg_cost_prop
    note_col = cfg.notion_portfolio_note_prop

    entries: Dict[str, PortfolioEntry] = {}
    for page in pages:
        props = page.get("properties", {})
        raw_code = _title_prop(props, code_col)
        code = normalize_tw_stock_code(raw_code)
        if not code:
            continue
        entry = PortfolioEntry(
            code=code,
            shares=_numeric_prop(props, shares_col),
            avg_cost=_numeric_prop(props, avg_col),
            note=_text_prop(props, note_col),
        )
        entries[code] = entry

    codes = tuple(entries.keys())
    logger.info("從 Notion 持股 DB 讀取 %d 檔：%s", len(codes), ",".join(codes))
    return codes, entries

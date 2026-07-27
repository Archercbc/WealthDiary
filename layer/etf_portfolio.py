"""ETF 持股爬蟲：從 ezmoney 統一投信頁面抓取基金投資組合，並存入 SQLite 歷史紀錄。"""
from __future__ import annotations

import html as html_lib
import logging
import os
import re
import sqlite3
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from zoneinfo import ZoneInfo

logger = logging.getLogger(__name__)

_TZ_TAIPEI = ZoneInfo("Asia/Taipei")
_BASE_URL = "https://www.ezmoney.com.tw/ETF/Fund/Info?fundCode={fund_code}"
_HOME_URL = "https://www.ezmoney.com.tw/"
_REQUEST_PAUSE = 2.0   # 禮貌性停頓（秒）
_MAX_RETRY = 3
_SESSION_CACHE: Any = None   # requests.Session 全域快取

# fundCode → 人類可讀名稱
FUND_CODE_NAMES: Dict[str, str] = {
    "49YTW": "00981A 主動統一台股增長",
    "46YTW": "00939 統一台灣高息動能",
    "61YTW": "00988A 主動統一全球創新",
    "36YTW": "00757 統一FANG+",
    "44YTW": "00931B 統一美債20年",
    "47YTW": "00966B 統一ESG投等債15+",
    "50YTW": "009811 統一美國50",
}


# ─── 爬蟲 ───────────────────────────────────────────────────────────────


def _get_session() -> Any:
    """取得（或建立）帶 Cookie 的 requests.Session。"""
    global _SESSION_CACHE
    try:
        import requests as _requests
    except ImportError:
        raise ImportError("請安裝 requests：pip install requests")

    if _SESSION_CACHE is not None:
        return _SESSION_CACHE

    sess = _requests.Session()
    sess.verify = (os.getenv("PUBLIC_DATA_SSL_VERIFY") or "true").strip().lower() not in (
        "0",
        "false",
        "no",
        "off",
    )
    if not sess.verify:
        try:
            import urllib3

            urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
        except Exception:
            pass
    sess.headers.update({
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/124.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.9",
        "Accept-Language": "zh-TW,zh;q=0.9",
    })
    # 先訪問首頁取得 ASP.NET Session Cookie（避免 302 無窮迴圈）
    try:
        sess.get(_HOME_URL, timeout=15)
        logger.debug("ezmoney 首頁 Cookie 已取得")
    except Exception as e:
        logger.warning("ezmoney 首頁 Cookie 取得失敗（將繼續）：%s", e)
    _SESSION_CACHE = sess
    return sess


def _fetch_html(fund_code: str) -> str:
    url = _BASE_URL.format(fund_code=fund_code)
    sess = _get_session()
    sess.headers["Referer"] = "https://www.ezmoney.com.tw/ETF/"
    for attempt in range(1, _MAX_RETRY + 1):
        try:
            resp = sess.get(url, timeout=30, allow_redirects=True)
            resp.raise_for_status()
            return resp.text
        except Exception as e:
            logger.warning("ezmoney 爬蟲第 %d 次失敗（%s）：%s", attempt, fund_code, e)
            # Session 可能過期，重建
            global _SESSION_CACHE
            _SESSION_CACHE = None
            if attempt < _MAX_RETRY:
                time.sleep(_REQUEST_PAUSE * attempt)
                _get_session()   # 重新取得 Cookie
    return ""


def _parse_record_date(page_html: str) -> str:
    """
    從頁面 HTML 抽取資料日期。
    ezmoney 資料嵌入 JSON 中，格式："TranDate":"2026-04-27T00:00:00"
    fallback：資料日期: YYYY/MM/DD
    """
    # 從嵌入 JSON 的 TranDate 欄位取日期
    m = re.search(r'"TranDate"\s*:\s*"(\d{4}-\d{2}-\d{2})', html_lib.unescape(page_html))
    if m:
        return m.group(1)
    # fallback：頁面顯示文字
    m2 = re.search(r"資料日期[：:]\s*(\d{4}/\d{2}/\d{2})", page_html)
    if m2:
        return m2.group(1).replace("/", "-")
    return datetime.now(_TZ_TAIPEI).strftime("%Y-%m-%d")


def _parse_stock_json(page_html: str) -> List[Dict[str, Any]]:
    """
    ezmoney 頁面將持股資料以 HTML-encoded JSON 嵌入頁面。
    格式：&quot;DetailCode&quot;:&quot;2330&quot;,&quot;DetailName&quot;:&quot;台積電&quot;,
          &quot;Share&quot;:9693000.0,...,&quot;NavRate&quot;:9.46
    先解碼 HTML entity 再用 regex 提取。
    """
    decoded = html_lib.unescape(page_html)

    # 找到嵌入的 JSON 陣列（含持股的那段）
    # 特徵：連續出現 DetailCode + DetailName + Share + NavRate
    # 使用 regex 逐一提取物件
    pattern = re.compile(
        r'"DetailCode"\s*:\s*"(\d{4,6})"'
        r'.*?"DetailName"\s*:\s*"([^"]+)"'
        r'.*?"Share"\s*:\s*([\d.]+)'
        r'.*?"NavRate"\s*:\s*([\d.]+)',
        re.S,
    )
    holdings: List[Dict[str, Any]] = []
    for m in pattern.finditer(decoded):
        code = m.group(1)
        name = m.group(2).strip()
        try:
            shares = int(float(m.group(3)))
        except (ValueError, TypeError):
            shares = 0
        try:
            weight = float(m.group(4))
        except (ValueError, TypeError):
            weight = 0.0
        if not name:
            name = code
        holdings.append({
            "code": code,
            "name": name,
            "shares": shares,
            "weight_pct": weight,
        })

    # 依 NavRate 降序（最重持股在前）
    holdings.sort(key=lambda x: -x["weight_pct"])
    logger.info("解析 ezmoney 嵌入 JSON：共 %d 筆持股", len(holdings))
    return holdings


# 向後兼容舊名稱
_parse_stock_table = _parse_stock_json


def fetch_etf_holdings(fund_code: str) -> Tuple[str, List[Dict[str, Any]]]:
    """
    爬取 ezmoney 指定 fundCode 的持股清單。
    回傳 (record_date_str, holdings_list)。
    record_date_str 格式：YYYY-MM-DD（來自頁面「資料日期」）。
    holdings 為 [{'code', 'name', 'shares', 'weight_pct'}]。
    """
    page = _fetch_html(fund_code)
    if not page:
        logger.error("ezmoney 頁面擷取失敗：%s", fund_code)
        return datetime.now(_TZ_TAIPEI).strftime("%Y-%m-%d"), []

    record_date = _parse_record_date(page)
    holdings = _parse_stock_table(page)
    return record_date, holdings


# ─── SQLite 存取 ────────────────────────────────────────────────────────


def _db_path(cfg: Any) -> Path:
    p = Path(getattr(cfg, "sqlite_cache_path", "output/quote_cache.sqlite"))
    if not p.is_absolute():
        p = Path.cwd() / p
    return p


def _ensure_etf_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS etf_holdings (
            fund_code   TEXT NOT NULL,
            record_date TEXT NOT NULL,
            stock_code  TEXT NOT NULL,
            stock_name  TEXT NOT NULL,
            shares      INTEGER NOT NULL DEFAULT 0,
            weight_pct  REAL NOT NULL DEFAULT 0.0,
            fetched_at  TEXT NOT NULL,
            PRIMARY KEY (fund_code, record_date, stock_code)
        );
        CREATE INDEX IF NOT EXISTS idx_etf_holdings_fund_date
            ON etf_holdings(fund_code, record_date);
        """
    )
    conn.commit()


def save_etf_holdings(
    cfg: Any,
    fund_code: str,
    record_date: str,
    holdings: List[Dict[str, Any]],
) -> int:
    """
    將持股清單寫入 SQLite（已存在的列用 REPLACE 覆蓋）。
    回傳寫入筆數。
    """
    if not holdings:
        return 0
    path = _db_path(cfg)
    path.parent.mkdir(parents=True, exist_ok=True)
    now = datetime.now(_TZ_TAIPEI).isoformat(timespec="seconds")
    rows = [
        (fund_code, record_date, h["code"], h["name"], h["shares"], h["weight_pct"], now)
        for h in holdings
    ]
    try:
        with sqlite3.connect(str(path), timeout=30) as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            _ensure_etf_schema(conn)
            conn.executemany(
                """
                REPLACE INTO etf_holdings
                    (fund_code, record_date, stock_code, stock_name, shares, weight_pct, fetched_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                rows,
            )
            conn.commit()
        logger.info(
            "已寫入 etf_holdings：%s %s %d 筆",
            fund_code, record_date, len(rows),
        )
        return len(rows)
    except Exception as e:
        logger.warning("寫入 etf_holdings 失敗（%s %s）：%s", fund_code, record_date, e)
        return 0


def load_etf_holdings_by_date(
    cfg: Any,
    fund_code: str,
    record_date: str,
) -> List[Dict[str, Any]]:
    """讀取指定日期的持股清單（不存在回傳空列表）。"""
    path = _db_path(cfg)
    if not path.is_file():
        return []
    try:
        with sqlite3.connect(str(path), timeout=30) as conn:
            conn.row_factory = sqlite3.Row
            _ensure_etf_schema(conn)
            cur = conn.execute(
                """
                SELECT stock_code as code, stock_name as name, shares, weight_pct
                FROM etf_holdings
                WHERE fund_code=? AND record_date=?
                ORDER BY weight_pct DESC
                """,
                (fund_code, record_date),
            )
            return [dict(r) for r in cur.fetchall()]
    except Exception as e:
        logger.debug("讀取 etf_holdings 失敗：%s", e)
        return []


def get_all_record_dates(cfg: Any, fund_code: str) -> List[str]:
    """取得指定 fund_code 所有曾記錄的日期（降序）。"""
    path = _db_path(cfg)
    if not path.is_file():
        return []
    try:
        with sqlite3.connect(str(path), timeout=30) as conn:
            _ensure_etf_schema(conn)
            cur = conn.execute(
                """
                SELECT DISTINCT record_date FROM etf_holdings
                WHERE fund_code=?
                ORDER BY record_date DESC
                """,
                (fund_code,),
            )
            return [row[0] for row in cur.fetchall()]
    except Exception as e:
        logger.debug("讀取 record_dates 失敗：%s", e)
        return []


def get_latest_two_dates(cfg: Any, fund_code: str) -> Tuple[Optional[str], Optional[str]]:
    """
    回傳 (今日最新日期, 前一個不同日期)，用於 delta 比較。
    若不足兩筆 → 回傳 (最新, None)。
    """
    dates = get_all_record_dates(cfg, fund_code)
    today = dates[0] if dates else None
    prev = dates[1] if len(dates) >= 2 else None
    return today, prev


def refresh_etf_holdings(cfg: Any, fund_code: str) -> Tuple[str, List[Dict[str, Any]]]:
    """
    主入口：
    若 SQLite 已有今日（台北時間）的資料 → 直接讀快取（不重複爬取）。
    否則 → 爬取 → 存檔 → 回傳。
    回傳 (record_date, holdings)。
    """
    today_str = datetime.now(_TZ_TAIPEI).strftime("%Y-%m-%d")

    # 先嘗試讀快取
    cached = load_etf_holdings_by_date(cfg, fund_code, today_str)
    if cached:
        logger.info(
            "ETF 持股已有今日快取：%s %s（%d 筆）",
            fund_code, today_str, len(cached),
        )
        return today_str, cached

    # 爬取並存檔
    logger.info("開始爬取 ezmoney ETF 持股：%s", fund_code)
    record_date, holdings = fetch_etf_holdings(fund_code)
    if holdings:
        save_etf_holdings(cfg, fund_code, record_date, holdings)
    return record_date, holdings


def get_etf_stock_codes(
    cfg: Any,
    fund_codes: List[str],
    min_weight_pct: float = 0.0,
) -> List[str]:
    """
    取得所有指定 ETF 的最新持股代號聯集（過濾 weight_pct < min_weight_pct）。
    回傳純數字代號清單（去重，依首次出現順序）。
    """
    seen: dict[str, None] = {}  # 有序去重
    for fc in fund_codes:
        _, holdings = refresh_etf_holdings(cfg, fc)
        for h in holdings:
            code = str(h.get("code", "")).strip()
            if not code:
                continue
            if min_weight_pct > 0 and h.get("weight_pct", 0.0) < min_weight_pct:
                continue
            seen[code] = None
    return list(seen.keys())

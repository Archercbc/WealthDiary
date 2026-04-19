"""L1 資料：台股名冊、MySQL/SQLite 快取、行情下載。"""
from __future__ import annotations

# ─── tw_name ─────────────────────────────────────────────────

import json
import logging
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

logger = logging.getLogger(__name__)

_JSON_PATH = Path(__file__).resolve().parent.parent / "data" / "tw_stock_names.json"
_FLAT_PATH = Path(__file__).resolve().parent.parent / "data" / "tw_stock_map.json"

_TWSE_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L"
_TPEX_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"

_CACHE: Optional[Dict[str, Any]] = None
_FLAT_CACHE: Optional[Dict[str, str]] = None


def _load_flat_map() -> Dict[str, str]:
    global _FLAT_CACHE
    if _FLAT_CACHE is not None:
        return _FLAT_CACHE
    _FLAT_CACHE = {}
    if _FLAT_PATH.is_file():
        try:
            raw = json.loads(_FLAT_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                _FLAT_CACHE = {
                    str(k): str(v).strip()
                    for k, v in raw.items()
                    if isinstance(v, str) and str(v).strip()
                }
        except Exception as e:
            logger.warning("讀取 %s 失敗：%s", _FLAT_PATH, e)
    return _FLAT_CACHE


def _load_json() -> Dict[str, Any]:
    global _CACHE
    if _CACHE is not None:
        return _CACHE
    if _JSON_PATH.is_file():
        try:
            _CACHE = json.loads(_JSON_PATH.read_text(encoding="utf-8"))
        except Exception as e:
            logger.warning("讀取 %s 失敗：%s", _JSON_PATH, e)
            _CACHE = {}
    else:
        logger.warning("找不到 %s，中文名將回退為 yfinance 英文名", _JSON_PATH)
        _CACHE = {}
    return _CACHE


def get_entry(code: str) -> Optional[Dict[str, Any]]:
    """code：純數字代號，例如 '2330'。"""
    if not code:
        return None
    data = _load_json()
    return data.get(code.strip())


def resolve_names_for_ticker(ticker: str, yf_name: str) -> Tuple[str, str, str]:
    """
    回傳 (name_zh, name_en, display_name)。
    display_name 優先中文；無對照時用 yfinance 英文名。
    """
    code = ticker.split(".")[0].strip()
    en = (yf_name or "").strip()
    zh_flat = _load_flat_map().get(code, "")
    row = get_entry(code)
    zh_row = (row.get("name") or "").strip() if row else ""
    zh = zh_flat or zh_row
    display = zh if zh else en
    return zh, en, display


def refresh_cache_from_api() -> int:
    """
    從 TWSE / TPEx 公開 API 重建 data/tw_stock_names.json。
    回傳寫入筆數。
    """

    def _fetch(url: str) -> list:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (compatible; StockMonitor/1.0)", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))

    out: Dict[str, Any] = {}
    try:
        for row in _fetch(_TWSE_URL):
            code = str(row.get("公司代號", "")).strip()
            name = str(row.get("公司簡稱", "")).strip()
            industry = str(row.get("產業別", "")).strip()
            if code.isdigit() and name:
                out[code] = {"name": name, "market": "TWSE", "industry": industry}
    except Exception as e:
        logger.warning("TWSE 公司清單失敗：%s", e)

    try:
        for row in _fetch(_TPEX_URL):
            code = str(row.get("SecuritiesCompanyCode", "")).strip()
            name = str(row.get("CompanyName", "")).strip()
            industry = str(row.get("Industry", "")).strip()
            if code.isdigit() and name:
                out[code] = {"name": name, "market": "TPEX", "industry": industry}
    except Exception as e:
        logger.warning("TPEx 公司清單失敗：%s", e)

    _JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    _JSON_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    global _CACHE
    _CACHE = out
    logger.info("已更新 %s，共 %d 筆", _JSON_PATH, len(out))
    return len(out)


# ─── mysql ───────────────────────────────────────────────────

import json
import logging
import os
from datetime import date, datetime, time, timezone
from typing import Any, List, Optional, Tuple
from urllib.parse import unquote, urlparse

from zoneinfo import ZoneInfo

import pandas as pd
import pymysql
from pymysql.cursors import DictCursor

logger = logging.getLogger(__name__)

_TZ = ZoneInfo("Asia/Taipei")
_MARKET_CLOSE = time(13, 30)

_DB_NAME = "stock_monitor"
_MIN_BARS = 65


def _mysql_connect_kwargs(*, with_database: bool) -> dict:
    url = (os.getenv("DATABASE_URL") or os.getenv("MYSQL_URL") or "").strip()
    if url:
        if "mysql+pymysql://" in url:
            url = "mysql://" + url.split("mysql+pymysql://", 1)[1]
        if url.startswith("mysql://"):
            p = urlparse(url)
            host = p.hostname or "localhost"
            user = unquote(p.username or "") or "root"
            pwd = unquote(p.password) if p.password else ""
            port = int(p.port or 3306)
            db = (p.path or "").lstrip("/") or _DB_NAME
            kw: dict = {
                "host": host,
                "user": user,
                "password": pwd,
                "port": port,
                "charset": "utf8mb4",
            }
            if with_database:
                kw["database"] = db
            return kw
    kw = {
        "host": os.getenv("MYSQL_HOST", "localhost"),
        "user": os.getenv("MYSQL_USER", "root"),
        "password": os.getenv("MYSQL_PASSWORD", ""),
        "port": int(os.getenv("MYSQL_PORT", "3306") or "3306"),
        "charset": "utf8mb4",
    }
    if with_database:
        kw["database"] = os.getenv("MYSQL_DATABASE", _DB_NAME)
    return kw


def _connect_db() -> pymysql.connections.Connection:
    return pymysql.connect(cursorclass=DictCursor, **_mysql_connect_kwargs(with_database=True))


def _connect_server() -> pymysql.connections.Connection:
    return pymysql.connect(cursorclass=DictCursor, **_mysql_connect_kwargs(with_database=False))


def ensure_schema() -> None:
    try:
        with _connect_server() as c:
            with c.cursor() as cur:
                cur.execute(
                    f"CREATE DATABASE IF NOT EXISTS `{_DB_NAME}` "
                    "DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
                )
            c.commit()
        with _connect_db() as c:
            with c.cursor() as cur:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS stock_daily_bars (
                        ticker VARCHAR(24) NOT NULL,
                        trade_date DATE NOT NULL,
                        open_price DECIMAL(16,4) NOT NULL,
                        high_price DECIMAL(16,4) NOT NULL,
                        low_price DECIMAL(16,4) NOT NULL,
                        close_price DECIMAL(16,4) NOT NULL,
                        volume BIGINT NOT NULL,
                        PRIMARY KEY (ticker, trade_date),
                        KEY idx_ticker_date (ticker, trade_date)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                    """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS stock_ticker_names (
                        ticker VARCHAR(24) NOT NULL PRIMARY KEY,
                        name VARCHAR(512) NOT NULL
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS scan_history (
                        id BIGINT AUTO_INCREMENT PRIMARY KEY,
                        scan_at DATETIME NOT NULL,
                        scan_date DATE NOT NULL,
                        code VARCHAR(16) NOT NULL,
                        ticker VARCHAR(24) NOT NULL,
                        name VARCHAR(512) NULL,
                        score DOUBLE NULL,
                        stage_b_score DOUBLE NULL,
                        price DOUBLE NULL,
                        signals_json JSON NULL,
                        stage_a_reasons_json JSON NULL,
                        stage_b_notes_json JSON NULL,
                        price_5d DOUBLE NULL,
                        price_20d DOUBLE NULL,
                        return_5d DOUBLE NULL,
                        return_20d DOUBLE NULL,
                        KEY idx_scan_history_date (scan_date),
                        KEY idx_scan_history_code (code)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                    """
                )
                for ddl in (
                    "ALTER TABLE scan_history ADD COLUMN return_20d DOUBLE NULL",
                    "ALTER TABLE scan_history ADD COLUMN score_tech DOUBLE NULL",
                    "ALTER TABLE scan_history ADD COLUMN score_fund DOUBLE NULL",
                    "ALTER TABLE scan_history ADD COLUMN source VARCHAR(32) NULL",
                ):
                    try:
                        cur.execute(ddl)
                    except Exception:
                        pass
            c.commit()
    except Exception as e:
        logger.warning("MySQL 初始化失敗（將僅使用 yfinance）：%s", e)


def _now_taipei() -> datetime:
    return datetime.now(_TZ)


def is_after_market_close_session() -> bool:
    """台股現貨收盤 13:30（台北時間）之後視為可使用當日收盤 DB 快取。"""
    n = _now_taipei().time()
    return n >= _MARKET_CLOSE


def _today_taipei() -> date:
    return _now_taipei().date()


def _mysql_cache_disabled() -> bool:
    v = (os.getenv("DISABLE_MYSQL_QUOTE_CACHE") or "").strip().lower()
    return v in ("1", "true", "yes", "on")


def _coerce_date(v: object) -> Optional[date]:
    """將 MySQL DATE / datetime / 字串統一成 date，避免 date 與 datetime 比對失敗。"""
    if v is None:
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    if isinstance(v, str) and len(v) >= 10:
        try:
            return date.fromisoformat(v[:10])
        except ValueError:
            return None
    return None


def save_ohlcv_to_mysql(ticker: str, name: str, ohlcv: pd.DataFrame) -> None:
    if ohlcv is None or ohlcv.empty:
        return
    df = ohlcv.copy()
    if isinstance(df.index, pd.DatetimeIndex):
        df = df.sort_index()
    else:
        df.index = pd.to_datetime(df.index)
        df = df.sort_index()

    rows = []
    for idx, row in df.iterrows():
        d = pd.Timestamp(idx).tz_localize(None).date()
        o = float(row.get("Open", row.get("open", 0)) or 0)
        h = float(row.get("High", row.get("high", 0)) or 0)
        low = float(row.get("Low", row.get("low", 0)) or 0)
        c = float(row.get("Close", row.get("close", 0)) or 0)
        v = int(float(row.get("Volume", row.get("volume", 0)) or 0))
        rows.append((ticker, d, o, h, low, c, v))

    if not rows:
        return

    try:
        with _connect_db() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "REPLACE INTO stock_ticker_names (ticker, name) VALUES (%s, %s)",
                    (ticker, name[:500]),
                )
                cur.executemany(
                    """
                    REPLACE INTO stock_daily_bars
                    (ticker, trade_date, open_price, high_price, low_price, close_price, volume)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    """,
                    rows,
                )
            conn.commit()
        logger.debug("已寫入 MySQL 日線 %d 筆：%s", len(rows), ticker)
    except Exception as e:
        logger.warning("寫入 MySQL 失敗（%s）：%s", ticker, e)


def load_ohlcv_from_db(ticker: str) -> Optional[Tuple[str, pd.DataFrame]]:
    """
    收盤後：若已有「今日（台北曆日）」收盤列且歷史筆數足夠，回傳 (name, ohlcv)；否則 None。
    """
    if _mysql_cache_disabled():
        logger.debug("已關閉 MySQL 行情快取（DISABLE_MYSQL_QUOTE_CACHE）：%s", ticker)
        return None

    if not is_after_market_close_session():
        return None

    today = _today_taipei()
    try:
        with _connect_db() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT name FROM stock_ticker_names WHERE ticker=%s LIMIT 1",
                    (ticker,),
                )
                nr = cur.fetchone()
                name = nr["name"] if nr else ticker

                cur.execute(
                    """
                    SELECT trade_date, open_price, high_price, low_price, close_price, volume
                    FROM stock_daily_bars
                    WHERE ticker=%s
                    ORDER BY trade_date ASC
                    """,
                    (ticker,),
                )
                bars = cur.fetchall()
    except Exception as e:
        logger.debug("讀取 MySQL 失敗（%s）：%s", ticker, e)
        return None

    if not bars or len(bars) < _MIN_BARS:
        return None

    last = bars[-1]
    last_d = _coerce_date(last.get("trade_date"))
    if last_d is None:
        logger.debug("MySQL 最後交易日無法解析，略過快取：%s", ticker)
        return None
    if last_d != today:
        logger.debug(
            "MySQL 快取略過（最後交易日 %s ≠ 台北今日 %s）：%s",
            last_d,
            today,
            ticker,
        )
        return None

    idx = pd.to_datetime([_coerce_date(r["trade_date"]) or r["trade_date"] for r in bars])
    df = pd.DataFrame(
        {
            "Open": [float(r["open_price"]) for r in bars],
            "High": [float(r["high_price"]) for r in bars],
            "Low": [float(r["low_price"]) for r in bars],
            "Close": [float(r["close_price"]) for r in bars],
            "Volume": [int(r["volume"]) for r in bars],
        },
        index=idx,
    )
    df.index.name = "Date"
    logger.info(
        "使用 MySQL 收盤快取（略過 yfinance）：%s（最後交易日=%s＝台北今日）",
        ticker,
        last_d,
    )
    return name, df


def insert_scan_history_for_candidates(cfg: Any, candidates: List[Any]) -> None:
    """寫入本次兩階段掃描精篩結果（供日後 IC／報酬回填）。需 Config.scan_history_enabled。"""
    if not getattr(cfg, "scan_history_enabled", True):
        return
    if not candidates:
        return
    try:
        ensure_schema()
    except Exception:
        return
    now = datetime.now(timezone.utc)
    scan_date = datetime.now(ZoneInfo("Asia/Taipei")).date()
    rows: List[tuple] = []
    for c in candidates:
        q = getattr(c, "q", None)
        if q is None:
            continue
        rows.append(
            (
                now,
                scan_date,
                str(getattr(c, "code", "")),
                str(getattr(c, "ticker", "")),
                (getattr(c, "name", None) or "")[:500],
                float(q.score),
                float(getattr(c, "stage_b_score", 0.0)),
                float(q.price),
                json.dumps(list(q.signals), ensure_ascii=False),
                json.dumps(getattr(c, "stage_a_reasons", []) or [], ensure_ascii=False),
                json.dumps(getattr(c, "stage_b_notes", []) or [], ensure_ascii=False),
                float(q.score_tech),
                float(q.score_fund),
                "scan",
            )
        )
    if not rows:
        return
    try:
        with _connect_db() as conn:
            with conn.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO scan_history
                    (scan_at, scan_date, code, ticker, name, score, stage_b_score, price,
                     signals_json, stage_a_reasons_json, stage_b_notes_json,
                     score_tech, score_fund, source)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    rows,
                )
            conn.commit()
        logger.info("已寫入 scan_history %d 筆", len(rows))
    except Exception as e:
        logger.warning("寫入 scan_history 失敗：%s", e)


def mysql_connection():
    """供回填等模組取得連線（會 ensure_schema）。"""
    ensure_schema()
    return _connect_db()


def mysql_try_init() -> None:
    ensure_schema()


# ─── sqlite_aux ────────────────────────────────────────────────

import json
import logging
import os
import sqlite3
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from zoneinfo import ZoneInfo

from config import Config

logger = logging.getLogger(__name__)

_TZ = ZoneInfo("Asia/Taipei")


def _disabled() -> bool:
    v = (os.getenv("DISABLE_SQLITE_AUX_CACHE") or "").strip().lower()
    return v in ("1", "true", "yes", "on")


def _db_path(cfg: Config) -> Path:
    p = Path(cfg.sqlite_cache_path)
    if not p.is_absolute():
        p = Path.cwd() / p
    return p


def _cache_date_taipei() -> str:
    return datetime.now(_TZ).date().isoformat()


def _pragma_wal(conn: sqlite3.Connection) -> None:
    try:
        conn.execute("PRAGMA journal_mode=WAL")
    except Exception:
        pass


def _ensure_aux_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS fundamental_cache (
            ticker TEXT NOT NULL,
            cache_date TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (ticker, cache_date)
        );
        CREATE TABLE IF NOT EXISTS news_cache (
            ticker TEXT NOT NULL,
            max_items INTEGER NOT NULL,
            fetched_at_epoch REAL NOT NULL,
            payload_json TEXT NOT NULL,
            PRIMARY KEY (ticker, max_items)
        );
        """
    )
    conn.commit()


def try_load_fundamental_dict(cfg: Config, ticker: str) -> Optional[Dict[str, Any]]:
    if _disabled() or not cfg.sqlite_aux_cache_enabled:
        return None
    path = _db_path(cfg)
    if not path.is_file():
        return None
    day = _cache_date_taipei()
    try:
        with sqlite3.connect(str(path), timeout=30) as conn:
            _ensure_aux_schema(conn)
            cur = conn.execute(
                "SELECT payload_json FROM fundamental_cache WHERE ticker=? AND cache_date=?",
                (ticker, day),
            )
            row = cur.fetchone()
    except Exception as e:
        logger.debug("讀取基本面快取失敗（%s）：%s", ticker, e)
        return None
    if not row:
        return None
    try:
        return json.loads(row[0])
    except Exception as e:
        logger.debug("解析基本面快取 JSON 失敗（%s）：%s", ticker, e)
        return None


def save_fundamental_dict(cfg: Config, ticker: str, data: Dict[str, Any]) -> None:
    if _disabled() or not cfg.sqlite_aux_cache_enabled:
        return
    path = _db_path(cfg)
    day = _cache_date_taipei()
    now = datetime.now(_TZ).isoformat(timespec="seconds")
    try:
        payload = json.dumps(data, ensure_ascii=False, default=str)
        path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(str(path), timeout=30) as conn:
            _pragma_wal(conn)
            _ensure_aux_schema(conn)
            conn.execute(
                """
                REPLACE INTO fundamental_cache (ticker, cache_date, payload_json, updated_at)
                VALUES (?, ?, ?, ?)
                """,
                (ticker, day, payload, now),
            )
            conn.commit()
        logger.debug("已寫入基本面快取：%s", ticker)
    except Exception as e:
        logger.warning("寫入基本面快取失敗（%s）：%s", ticker, e)


def try_load_news_items(cfg: Config, ticker: str, max_items: int) -> Optional[List[Dict[str, Any]]]:
    if _disabled() or not cfg.sqlite_aux_cache_enabled:
        return None
    path = _db_path(cfg)
    if not path.is_file():
        return None
    ttl = max(60, int(cfg.news_cache_ttl_seconds))
    try:
        with sqlite3.connect(str(path), timeout=30) as conn:
            _pragma_wal(conn)
            _ensure_aux_schema(conn)
            cur = conn.execute(
                "SELECT fetched_at_epoch, payload_json FROM news_cache WHERE ticker=? AND max_items=?",
                (ticker, max_items),
            )
            row = cur.fetchone()
    except Exception as e:
        logger.debug("讀取新聞快取失敗（%s）：%s", ticker, e)
        return None
    if not row:
        return None
    fetched_at, raw = row[0], row[1]
    if time.time() - float(fetched_at) > ttl:
        return None
    try:
        out = json.loads(raw)
        if isinstance(out, list):
            return out
    except Exception as e:
        logger.debug("解析新聞快取 JSON 失敗（%s）：%s", ticker, e)
    return None


def save_news_items(
    cfg: Config,
    ticker: str,
    max_items: int,
    items: List[Dict[str, Any]],
) -> None:
    if _disabled() or not cfg.sqlite_aux_cache_enabled:
        return
    path = _db_path(cfg)
    try:
        payload = json.dumps(items, ensure_ascii=False, default=str)
        path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(str(path), timeout=30) as conn:
            _pragma_wal(conn)
            _ensure_aux_schema(conn)
            conn.execute(
                """
                REPLACE INTO news_cache (ticker, max_items, fetched_at_epoch, payload_json)
                VALUES (?, ?, ?, ?)
                """,
                (ticker, max_items, time.time(), payload),
            )
            conn.commit()
        logger.debug("已寫入新聞快取：%s", ticker)
    except Exception as e:
        logger.warning("寫入新聞快取失敗（%s）：%s", ticker, e)


# ─── sqlite_quote ────────────────────────────────────────────

import logging
import os
import sqlite3
from datetime import date, datetime
from pathlib import Path
from typing import Optional, Tuple

import pandas as pd
from zoneinfo import ZoneInfo

from config import Config

logger = logging.getLogger(__name__)

_TZ = ZoneInfo("Asia/Taipei")
_MIN_BARS = 65


def _disabled() -> bool:
    v = (os.getenv("DISABLE_SQLITE_QUOTE_CACHE") or "").strip().lower()
    return v in ("1", "true", "yes", "on")


def _today_taipei() -> date:
    return datetime.now(_TZ).date()


def _db_path(cfg: Config) -> Path:
    p = Path(cfg.sqlite_cache_path)
    if not p.is_absolute():
        p = Path.cwd() / p
    return p


def _ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS sqlite_ticker_names (
            ticker TEXT PRIMARY KEY,
            name TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sqlite_daily_bars (
            ticker TEXT NOT NULL,
            trade_date TEXT NOT NULL,
            open_price REAL NOT NULL,
            high_price REAL NOT NULL,
            low_price REAL NOT NULL,
            close_price REAL NOT NULL,
            volume INTEGER NOT NULL,
            PRIMARY KEY (ticker, trade_date)
        );
        CREATE INDEX IF NOT EXISTS idx_sqlite_daily_ticker_date
        ON sqlite_daily_bars(ticker, trade_date);
        """
    )
    conn.commit()


def _coerce_date_sql(v: object) -> Optional[date]:
    if v is None:
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    if isinstance(v, str) and len(v) >= 10:
        try:
            return date.fromisoformat(v[:10])
        except ValueError:
            return None
    return None


def sqlite_quote_save_ohlcv(cfg: Config, ticker: str, name: str, ohlcv: pd.DataFrame) -> None:
    if _disabled() or not cfg.sqlite_quote_cache_enabled:
        return
    if ohlcv is None or ohlcv.empty:
        return
    df = ohlcv.copy()
    if isinstance(df.index, pd.DatetimeIndex):
        df = df.sort_index()
    else:
        df.index = pd.to_datetime(df.index)
        df = df.sort_index()
    rows = []
    for idx, row in df.iterrows():
        d = pd.Timestamp(idx).tz_localize(None).date()
        o = float(row.get("Open", row.get("open", 0)) or 0)
        h = float(row.get("High", row.get("high", 0)) or 0)
        low = float(row.get("Low", row.get("low", 0)) or 0)
        c = float(row.get("Close", row.get("close", 0)) or 0)
        v = int(float(row.get("Volume", row.get("volume", 0)) or 0))
        rows.append((ticker, d.isoformat(), o, h, low, c, v))
    if not rows:
        return
    path = _db_path(cfg)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(str(path)) as conn:
            _ensure_schema(conn)
            conn.execute(
                "REPLACE INTO sqlite_ticker_names (ticker, name) VALUES (?, ?)",
                (ticker, name[:500]),
            )
            conn.executemany(
                """
                REPLACE INTO sqlite_daily_bars
                (ticker, trade_date, open_price, high_price, low_price, close_price, volume)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                rows,
            )
            conn.commit()
        logger.debug("已寫入 SQLite 日線 %d 筆：%s", len(rows), ticker)
    except Exception as e:
        logger.warning("寫入 SQLite 行情快取失敗（%s）：%s", ticker, e)


def sqlite_quote_load_ohlcv(cfg: Config, ticker: str) -> Optional[Tuple[str, pd.DataFrame]]:
    if _disabled() or not cfg.sqlite_quote_cache_enabled:
        return None
    if not is_after_market_close_session():
        return None
    today = _today_taipei()
    path = _db_path(cfg)
    if not path.is_file():
        return None
    try:
        with sqlite3.connect(str(path)) as conn:
            conn.row_factory = sqlite3.Row
            cur = conn.execute(
                "SELECT name FROM sqlite_ticker_names WHERE ticker=? LIMIT 1", (ticker,)
            )
            nr = cur.fetchone()
            name = nr["name"] if nr else ticker
            cur = conn.execute(
                """
                SELECT trade_date, open_price, high_price, low_price, close_price, volume
                FROM sqlite_daily_bars
                WHERE ticker=?
                ORDER BY trade_date ASC
                """,
                (ticker,),
            )
            bars = cur.fetchall()
    except Exception as e:
        logger.debug("讀取 SQLite 行情失敗（%s）：%s", ticker, e)
        return None
    if not bars or len(bars) < _MIN_BARS:
        return None
    last = bars[-1]
    last_d = _coerce_date_sql(last["trade_date"])
    if last_d is None or last_d != today:
        return None
    idx = pd.to_datetime([_coerce_date_sql(r["trade_date"]) or r["trade_date"] for r in bars])
    df = pd.DataFrame(
        {
            "Open": [float(r["open_price"]) for r in bars],
            "High": [float(r["high_price"]) for r in bars],
            "Low": [float(r["low_price"]) for r in bars],
            "Close": [float(r["close_price"]) for r in bars],
            "Volume": [int(r["volume"]) for r in bars],
        },
        index=idx,
    )
    df.index.name = "Date"
    logger.info(
        "使用 SQLite 收盤快取（略過 yfinance）：%s（最後交易日=%s）",
        ticker,
        last_d,
    )
    return name, df


def sqlite_quote_try_init(cfg: Config) -> None:
    if not cfg.sqlite_quote_cache_enabled or _disabled():
        return
    try:
        path = _db_path(cfg)
        path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(str(path)) as conn:
            _ensure_schema(conn)
    except Exception as e:
        logger.warning("SQLite 行情快取初始化失敗：%s", e)


# ─── data_layer ────────────────────────────────────────────────

import logging
from dataclasses import dataclass
from typing import Optional

import pandas as pd
import yfinance as yf
from tenacity import (
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from config import Config

logger = logging.getLogger(__name__)

_db_initialized = False
_sqlite_init_done = False


def _ensure_mysql() -> None:
    global _db_initialized
    if not _db_initialized:
        mysql_try_init()
        _db_initialized = True


def _ensure_sqlite_cache(cfg: Config) -> None:
    global _sqlite_init_done
    if cfg.sqlite_quote_cache_enabled and not _sqlite_init_done:
        sqlite_quote_try_init(cfg)
        _sqlite_init_done = True


def normalize_tw_stock_code(raw: str) -> str:
    """從 '2330'、'2330.TW'、'2330.TWO' 等格式抽出純數字台股代號。"""
    s = raw.strip().upper().replace(" ", "")
    if not s:
        return ""
    for suf in (".TWO", ".TW"):
        if s.endswith(suf):
            s = s[: -len(suf)]
            break
    return "".join(c for c in s if c.isdigit())


@dataclass(frozen=True)
class QuoteBundle:
    ticker: str
    name: str
    ohlcv: pd.DataFrame


def _normalize(df: pd.DataFrame) -> pd.DataFrame:
    if isinstance(df.columns, pd.MultiIndex):
        df = df.copy()
        df.columns = df.columns.get_level_values(0)
    return df


@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=1, max=10),
    retry=retry_if_exception_type(Exception),
    reraise=True,
)
def _download(ticker: str, period: str) -> pd.DataFrame:
    return yf.download(ticker, period=period, progress=False, auto_adjust=True)


def fetch_quote(cfg: Config, ticker: str) -> Optional[QuoteBundle]:
    """
    取得行情 K 線。

    **SQLite 快取**（`SQLITE_QUOTE_CACHE_ENABLED`／`DISABLE_SQLITE_QUOTE_CACHE=1`）與 **MySQL 快取**（`DISABLE_MYSQL_QUOTE_CACHE=1`）僅在：
    台北時間 **≥ 13:30**，且資料庫該標的 **最後一筆 trade_date 等於台北「今日」曆日**、筆數足夠時，
    才略過 yfinance。若最後一筆仍是 **上一交易日**（例如昨天跑過、今天尚未寫入今日列），會改抓 yfinance。

    **13:30 前**：不讀「收盤快取」條件，一律即時下載；成功後仍會寫入 DB。

    讀取順序：**SQLite（本地）→ MySQL → yfinance**；寫入時 SQLite 與 MySQL 皆更新（若啟用）。
    """
    code = normalize_tw_stock_code(ticker)
    if not code:
        logger.warning("無效台股代號：%s", ticker)
        return None

    _ensure_mysql()
    _ensure_sqlite_cache(cfg)

    for suffix in (".TW", ".TWO"):
        sym = f"{code}{suffix}"

        cached_sqlite = sqlite_quote_load_ohlcv(cfg, sym)
        if cached_sqlite is not None:
            name, df = cached_sqlite
            return QuoteBundle(ticker=sym, name=name, ohlcv=df)

        cached = load_ohlcv_from_db(sym)
        if cached is not None:
            name, df = cached
            return QuoteBundle(ticker=sym, name=name, ohlcv=df)

        try:
            raw = _download(sym, cfg.yfinance_period)
        except Exception as e:
            logger.info("下載失敗 %s：%s", sym, e)
            continue
        if raw is None or raw.empty:
            if suffix == ".TW":
                logger.warning(
                    "無有效行情 %s，改試上櫃 %s.TWO",
                    sym,
                    code,
                )
            continue
        tk = yf.Ticker(sym)
        try:
            name = str(tk.info.get("shortName") or sym)
        except Exception:
            name = sym
        df = _normalize(raw).sort_index()
        sqlite_quote_save_ohlcv(cfg, sym, name, df)
        save_ohlcv_to_mysql(sym, name, df)
        return QuoteBundle(ticker=sym, name=name, ohlcv=df)

    logger.warning("無法取得行情（已試 .TW / .TWO）：%s", code)
    return None

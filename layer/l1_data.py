"""L1 資料：台股名冊、MySQL/SQLite 快取、行情下載。"""
from __future__ import annotations

import json
import logging
import math
import os
import sqlite3
import threading
import time
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, time as dt_time, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import unquote, urlparse

from zoneinfo import ZoneInfo

import pandas as pd

from config import Config

logger = logging.getLogger(__name__)

# 序列化寫入 SQLite 行情表，避免多執行緒同時 REPLACE 造成 database is locked
_SQLITE_QUOTE_WRITE_LOCK = threading.Lock()

_TZ_TAIPEI = ZoneInfo("Asia/Taipei")
_MARKET_CLOSE_TP = dt_time(13, 30)
_MIN_BARS = 65

# ─── tw_name ─────────────────────────────────────────────────

_JSON_PATH = Path(__file__).resolve().parent.parent / "data" / "tw_stock_names.json"
_FLAT_PATH = Path(__file__).resolve().parent.parent / "data" / "tw_stock_map.json"

_TWSE_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L"
_TPEX_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"

# 上市日線（證交所）；櫃買日線（櫃買中心 www API，與 twstock 相同來源）
_TWSE_STOCK_DAY = "https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY"
_TPEX_TRADING_STOCK = "https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock"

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
        logger.warning("找不到 %s，中文名將回退為代號", _JSON_PATH)
        _CACHE = {}
    return _CACHE


def get_entry(code: str) -> Optional[Dict[str, Any]]:
    """code：純數字代號，例如 '2330'。"""
    if not code:
        return None
    data = _load_json()
    return data.get(code.strip())


def _suffix_order_for_code(code: str) -> Tuple[str, ...]:
    """依名冊 market 只試正確後綴，避免 .TW/.TWO 錯檔汙染快取與同價 bug。"""
    row = get_entry(code)
    if row:
        m = str(row.get("market") or "").upper()
        if m == "TWSE":
            return (".TW",)
        if m == "TPEX":
            return (".TWO",)
    return (".TW", ".TWO")


def _etf_like_code(code: str) -> bool:
    return len(code) >= 4 and (code.startswith("00") or code.startswith("009"))


def _ohlcv_suspicious(code: str, sym: str, df: pd.DataFrame) -> bool:
    """快取／API 若錯市場或錯檔，收盤會不合理；True = 勿採用。"""
    try:
        last = float(df["Close"].iloc[-1])
    except Exception:
        return True
    if not math.isfinite(last) or last <= 0:
        return True
    try:
        ts = pd.Timestamp(df.index[-1])
        if ts.weekday() >= 5:
            logger.warning("%s 最後一筆為週末，行情可疑", sym)
            return True
    except Exception:
        pass
    row = get_entry(code)
    mkt = (row or {}).get("market")
    if _etf_like_code(code):
        return False
    if mkt == "TWSE" and sym.endswith(".TW"):
        if last < 5.0:
            logger.warning("價格合理性警告（%s）：%.2f 可能錯檔／錯市場", sym, last)
            return True
        # 常見權值／大型股：異常低價多為快取或後綴錯置
        if code in ("2330", "2303", "2317", "2338", "2454", "2881", "2882", "2891", "2888") and last < 25.0:
            logger.warning("價格合理性警告（%s）：%.2f 與上市大型股區間不符，略過", sym, last)
            return True
    return False


def resolve_names_for_ticker(ticker: str, yf_name: str) -> Tuple[str, str, str]:
    """
    回傳 (name_zh, name_en, display_name)。
    display_name 優先中文；無對照時用英文欄位或代號。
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

_DB_NAME = "stock_monitor"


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


def _connect_db() -> Any:
    import pymysql
    from pymysql.cursors import DictCursor

    return pymysql.connect(cursorclass=DictCursor, **_mysql_connect_kwargs(with_database=True))


def _connect_server() -> Any:
    import pymysql
    from pymysql.cursors import DictCursor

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
        logger.warning("MySQL 初始化失敗（行情將僅寫入 SQLite／官方 API）：%s", e)


def _now_taipei() -> datetime:
    return datetime.now(_TZ_TAIPEI)


def is_after_market_close_session() -> bool:
    """台股現貨收盤 13:30（台北時間）之後視為可使用當日收盤 DB 快取。"""
    n = _now_taipei().time()
    return n >= _MARKET_CLOSE_TP


def _today_taipei_date() -> date:
    return datetime.now(_TZ_TAIPEI).date()


def _mysql_cache_disabled() -> bool:
    v = (
        os.getenv("DISABLE_MYSQL_QUOTE_CACHE")
        or os.getenv("MYSQL_DISABLED")
        or ""
    ).strip().lower()
    return v in ("1", "true", "yes", "on")


def _mysql_coerce_trade_date(v: object) -> Optional[date]:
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
    if _mysql_cache_disabled():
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
        o = _row_float_ohlcv(row, "Open", "open")
        h = _row_float_ohlcv(row, "High", "high")
        low = _row_float_ohlcv(row, "Low", "low")
        c = _row_float_ohlcv(row, "Close", "close")
        v = _row_volume_ohlcv(row, "Volume", "volume")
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

    today = _today_taipei_date()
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
    last_d = _mysql_coerce_trade_date(last.get("trade_date"))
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

    idx = pd.to_datetime(
        [_mysql_coerce_trade_date(r["trade_date"]) or r["trade_date"] for r in bars]
    )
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
        "使用 MySQL 收盤快取（略過網路）：%s（最後交易日=%s＝台北今日）",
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
    scan_date = _today_taipei_date()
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


def _sqlite_aux_disabled() -> bool:
    v = (os.getenv("DISABLE_SQLITE_AUX_CACHE") or "").strip().lower()
    return v in ("1", "true", "yes", "on")


def _sqlite_aux_db_path(cfg: Config) -> Path:
    p = Path(cfg.sqlite_cache_path)
    if not p.is_absolute():
        p = Path.cwd() / p
    return p


def _cache_date_taipei() -> str:
    return _today_taipei_date().isoformat()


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
    if _sqlite_aux_disabled() or not cfg.sqlite_aux_cache_enabled:
        return None
    path = _sqlite_aux_db_path(cfg)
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
    if _sqlite_aux_disabled() or not cfg.sqlite_aux_cache_enabled:
        return
    path = _sqlite_aux_db_path(cfg)
    day = _cache_date_taipei()
    now = datetime.now(_TZ_TAIPEI).isoformat(timespec="seconds")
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
    if _sqlite_aux_disabled() or not cfg.sqlite_aux_cache_enabled:
        return None
    path = _sqlite_aux_db_path(cfg)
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
    if _sqlite_aux_disabled() or not cfg.sqlite_aux_cache_enabled:
        return
    path = _sqlite_aux_db_path(cfg)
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


def _sqlite_quote_disabled() -> bool:
    v = (os.getenv("DISABLE_SQLITE_QUOTE_CACHE") or "").strip().lower()
    return v in ("1", "true", "yes", "on")


def _sqlite_quote_db_path(cfg: Config) -> Path:
    p = Path(cfg.sqlite_cache_path)
    if not p.is_absolute():
        p = Path.cwd() / p
    return p


def _ensure_sqlite_quote_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS quote_ticker_names (
            ticker TEXT PRIMARY KEY,
            name TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS quote_daily_bars (
            ticker TEXT NOT NULL,
            trade_date TEXT NOT NULL,
            open_price REAL NOT NULL,
            high_price REAL NOT NULL,
            low_price REAL NOT NULL,
            close_price REAL NOT NULL,
            volume INTEGER NOT NULL,
            PRIMARY KEY (ticker, trade_date)
        );
        CREATE INDEX IF NOT EXISTS idx_quote_daily_ticker_date
        ON quote_daily_bars(ticker, trade_date);
        """
    )
    conn.commit()


def _sqlite_quote_coerce_date(v: object) -> Optional[date]:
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


def _ohlcv_cell_scalar(val: object) -> object:
    if isinstance(val, pd.Series):
        if val.empty:
            return None
        val = val.iloc[0]
    return val


def _row_float_ohlcv(row: pd.Series, *keys: str, default: float = 0.0) -> float:
    for k in keys:
        if k not in row.index:
            continue
        v = _ohlcv_cell_scalar(row[k])
        if v is None:
            continue
        try:
            return float(v)
        except (TypeError, ValueError):
            continue
    return default


def _row_volume_ohlcv(row: pd.Series, *keys: str) -> int:
    v = _row_float_ohlcv(row, *keys, default=0.0)
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def sqlite_quote_save_ohlcv(cfg: Config, ticker: str, name: str, ohlcv: pd.DataFrame) -> None:
    if _sqlite_quote_disabled() or not cfg.sqlite_quote_cache_enabled:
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
        o = _row_float_ohlcv(row, "Open", "open")
        h = _row_float_ohlcv(row, "High", "high")
        low = _row_float_ohlcv(row, "Low", "low")
        c = _row_float_ohlcv(row, "Close", "close")
        v = _row_volume_ohlcv(row, "Volume", "volume")
        rows.append((ticker, d.isoformat(), o, h, low, c, v))
    if not rows:
        return
    path = _sqlite_quote_db_path(cfg)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        # 單一 writer，與 WAL/timeout 一併降低 locked 機率
        with _SQLITE_QUOTE_WRITE_LOCK:
            with sqlite3.connect(str(path), timeout=30) as conn:
                _pragma_wal(conn)
                _ensure_sqlite_quote_schema(conn)
                conn.execute(
                    "REPLACE INTO quote_ticker_names (ticker, name) VALUES (?, ?)",
                    (ticker, name[:500]),
                )
                conn.executemany(
                    """
                    REPLACE INTO quote_daily_bars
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
    if _sqlite_quote_disabled() or not cfg.sqlite_quote_cache_enabled:
        return None
    if not is_after_market_close_session():
        return None
    today = _today_taipei_date()
    path = _sqlite_quote_db_path(cfg)
    if not path.is_file():
        return None
    try:
        with sqlite3.connect(str(path), timeout=30) as conn:
            _pragma_wal(conn)
            conn.row_factory = sqlite3.Row
            cur = conn.execute(
                "SELECT name FROM quote_ticker_names WHERE ticker=? LIMIT 1", (ticker,)
            )
            nr = cur.fetchone()
            name = nr["name"] if nr else ticker
            cur = conn.execute(
                """
                SELECT trade_date, open_price, high_price, low_price, close_price, volume
                FROM quote_daily_bars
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
    last_d = _sqlite_quote_coerce_date(last["trade_date"])
    if last_d is None or last_d != today:
        return None
    idx = pd.to_datetime(
        [_sqlite_quote_coerce_date(r["trade_date"]) or r["trade_date"] for r in bars]
    )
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
        "使用 SQLite 收盤快取（略過網路）：%s（最後交易日=%s）",
        ticker,
        last_d,
    )
    return name, df


def sqlite_quote_try_init(cfg: Config) -> None:
    if not cfg.sqlite_quote_cache_enabled or _sqlite_quote_disabled():
        return
    try:
        path = _sqlite_quote_db_path(cfg)
        path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(str(path), timeout=30) as conn:
            _pragma_wal(conn)
            _ensure_sqlite_quote_schema(conn)
    except Exception as e:
        logger.warning("SQLite 行情快取初始化失敗：%s", e)


# ─── data_layer ────────────────────────────────────────────────

_db_initialized = False
_sqlite_init_done = False


def _ensure_mysql() -> None:
    global _db_initialized
    if _mysql_cache_disabled():
        _db_initialized = True
        return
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


def normalize_quote_ohlcv(df: Optional[pd.DataFrame]) -> Optional[pd.DataFrame]:
    """
    壓成單一 Open / High / Low / Close / Volume。
    來源在異常回應或欄位重複時，Close 可能變成多欄 DataFrame，後續 rolling 會崩潰。
    """
    if df is None or df.empty:
        return None
    x = df.copy()
    if isinstance(x.columns, pd.MultiIndex):
        x.columns = x.columns.get_level_values(0)
    x.columns = [str(c).strip() for c in x.columns]
    x = x.loc[:, ~pd.Index(x.columns).duplicated(keep="first")]
    x = x.sort_index()

    lower_first: Dict[str, str] = {}
    for c in x.columns:
        k = c.lower()
        if k not in lower_first:
            lower_first[k] = c

    def take_series(col_key: str) -> Optional[pd.Series]:
        k = col_key.lower()
        if k not in lower_first:
            return None
        s = x[lower_first[k]]
        if isinstance(s, pd.DataFrame):
            s = s.iloc[:, 0]
        ser = pd.to_numeric(pd.Series(s, index=x.index, copy=False), errors="coerce")
        return ser

    o = take_series("open")
    h = take_series("high")
    lo = take_series("low")
    c = take_series("close")
    if c is None:
        c = take_series("adj close")
    v = take_series("volume")
    if o is None or h is None or lo is None or c is None or v is None:
        return None

    vol = pd.to_numeric(v, errors="coerce").fillna(0).clip(lower=0)
    vol = vol.round().astype("int64", copy=False)

    out = pd.DataFrame(
        {
            "Open": o.astype("float64", copy=False),
            "High": h.astype("float64", copy=False),
            "Low": lo.astype("float64", copy=False),
            "Close": c.astype("float64", copy=False),
            "Volume": vol,
        },
        index=x.index,
    )
    out.index.name = getattr(df.index, "name", None) or "Date"
    return out


def _period_to_months(period: str) -> int:
    """將 YFINANCE_PERIOD（如 14mo、1y）轉成要抓的曆月數。"""
    p = (period or "14mo").strip().lower()
    if p.endswith("mo"):
        try:
            return max(1, min(120, int(p[:-2])))
        except ValueError:
            return 14
    if p.endswith("y"):
        try:
            return max(1, min(120, int(p[:-1]) * 12))
        except ValueError:
            return 14
    if p.endswith("d"):
        try:
            return max(1, min(120, max(1, int(p[:-1]) // 28)))
        except ValueError:
            return 14
    return 14


def _parse_roc_date_cell(s: str) -> Optional[date]:
    """解析 '113/09/02' 或西元 '2024/09/02' 為 date。"""
    s = str(s).strip().replace("*", "")
    parts = s.split("/")
    if len(parts) != 3:
        return None
    try:
        y, m, d = int(parts[0]), int(parts[1]), int(parts[2])
        if y < 1000:
            y += 1911
        return date(y, m, d)
    except ValueError:
        return None


def _parse_num_cell(val: object) -> Optional[float]:
    if val is None:
        return None
    s = str(val).strip()
    if s == "--" or s == "":
        return None
    try:
        return float(s.replace(",", ""))
    except ValueError:
        return None


def _http_json_get(url: str) -> Optional[dict]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; StockMonitor/1.0)",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        logger.debug("HTTP JSON 失敗 %s：%s", url[:80], e)
        return None


def _twse_month_bars(code: str, year: int, month: int) -> List[Tuple[date, float, float, float, float, int]]:
    """單月上市日線；回傳 (date, o, h, l, c, volume)。"""
    date_param = f"{year}{month:02d}01"
    url = (
        f"{_TWSE_STOCK_DAY}?date={date_param}&stockNo={code}&response=json"
    )
    payload = _http_json_get(url)
    if not payload or payload.get("stat") != "OK":
        return []
    fields = payload.get("fields") or []
    idx: Dict[str, int] = {}
    for i, name in enumerate(fields):
        if isinstance(name, str):
            idx[name.strip()] = i
    def col(*names: str) -> Optional[int]:
        for n in names:
            if n in idx:
                return idx[n]
        return None
    i_date = col("日期")
    i_vol = col("成交股數")
    i_open = col("開盤價")
    i_high = col("最高價")
    i_low = col("最低價")
    i_close = col("收盤價")
    if i_date is None or any(
        x is None for x in (i_vol, i_open, i_high, i_low, i_close)
    ):
        return []
    out: List[Tuple[date, float, float, float, float, int]] = []
    for row in payload.get("data") or []:
        if not isinstance(row, (list, tuple)) or len(row) <= max(
            i_date, i_vol, i_open, i_high, i_low, i_close
        ):
            continue
        d = _parse_roc_date_cell(str(row[i_date]))
        if d is None:
            continue
        o = _parse_num_cell(row[i_open])
        h = _parse_num_cell(row[i_high])
        lo = _parse_num_cell(row[i_low])
        c = _parse_num_cell(row[i_close])
        vraw = _parse_num_cell(row[i_vol])
        if o is None or h is None or lo is None or c is None or vraw is None:
            continue
        out.append((d, o, h, lo, c, int(vraw)))
    return out


def _tpex_month_bars(code: str, year: int, month: int) -> List[Tuple[date, float, float, float, float, int]]:
    """單月上櫃日線（tables[0].data 依序：日期、股數…）。"""
    date_param = f"{year}/{month:02d}/01"
    url = (
        f"{_TPEX_TRADING_STOCK}?date={date_param}&code={code}&response=json"
    )
    payload = _http_json_get(url)
    if not payload:
        return []
    stat = str(payload.get("stat") or "").lower()
    if stat != "ok":
        return []
    tables = payload.get("tables") or []
    if not tables:
        return []
    rows = (tables[0] or {}).get("data") or []
    out: List[Tuple[date, float, float, float, float, int]] = []
    for row in rows:
        if not isinstance(row, (list, tuple)) or len(row) < 9:
            continue
        d = _parse_roc_date_cell(str(row[0]))
        if d is None:
            continue
        # 櫃買成交量欄位為「千股」，與 twstock 一致乘以 1000
        v_thousand = _parse_num_cell(row[1])
        o = _parse_num_cell(row[3])
        h = _parse_num_cell(row[4])
        lo = _parse_num_cell(row[5])
        c = _parse_num_cell(row[6])
        if v_thousand is None or o is None or h is None or lo is None or c is None:
            continue
        vol = int(v_thousand * 1000.0)
        out.append((d, o, h, lo, c, vol))
    return out


def _aggregate_tw_ohlcv(
    code: str, market: str, n_months: int
) -> pd.DataFrame:
    """合併近 n_months 個曆月之日線（台北今日往回）。"""
    today = _today_taipei_date()
    y, m = today.year, today.month
    by_day: Dict[date, Tuple[float, float, float, float, int]] = {}
    for _ in range(max(1, n_months)):
        if market == "twse":
            chunk = _twse_month_bars(code, y, m)
            time.sleep(0.12)  # 略為節流，避免連續請求過密
        else:
            chunk = _tpex_month_bars(code, y, m)
            time.sleep(0.12)
        for d, o, h, lo, c, v in chunk:
            by_day[d] = (o, h, lo, c, v)
        m -= 1
        if m == 0:
            m = 12
            y -= 1
    if not by_day:
        return pd.DataFrame()
    days_sorted = sorted(by_day.keys())
    idx = pd.to_datetime([datetime(dt.year, dt.month, dt.day) for dt in days_sorted])
    ohlc: List[List[float]] = []
    vols: List[int] = []
    for d in days_sorted:
        o, h, lo, c, v = by_day[d]
        ohlc.append([o, h, lo, c])
        vols.append(v)
    df = pd.DataFrame(
        {
            "Open": [x[0] for x in ohlc],
            "High": [x[1] for x in ohlc],
            "Low": [x[2] for x in ohlc],
            "Close": [x[3] for x in ohlc],
            "Volume": vols,
        },
        index=idx,
    )
    df.index.name = "Date"
    return df


def fetch_tw_daily_ohlcv_for_months(sym: str, code: str, months: int) -> pd.DataFrame:
    """
    證交所／櫃買逐月合併日線（曆月數由呼叫端決定）；失敗回傳空 DataFrame。
    供歷史回填、大盤情境等複用。
    """
    if sym.endswith(".TW"):
        market = "twse"
    elif sym.endswith(".TWO"):
        market = "tpex"
    else:
        return pd.DataFrame()
    n = max(1, min(120, int(months)))
    try:
        raw = _aggregate_tw_ohlcv(code, market, n)
    except Exception as e:
        logger.debug("台灣官方日線失敗 %s：%s", sym, e)
        return pd.DataFrame()
    return raw if raw is not None else pd.DataFrame()


def fetch_quote(cfg: Config, ticker: str) -> Optional[QuoteBundle]:
    """
    取得行情 K 線。

    **SQLite 快取**（`SQLITE_QUOTE_CACHE_ENABLED`／`DISABLE_SQLITE_QUOTE_CACHE=1`）與 **MySQL 快取**（`DISABLE_MYSQL_QUOTE_CACHE=1`）僅在：
    台北時間 **≥ 13:30**，且資料庫該標的 **最後一筆 trade_date 等於台北「今日」曆日**、筆數足夠時，
    才略過網路。若最後一筆仍是 **上一交易日**，會改抓證交所／櫃買日線。

    **13:30 前**：不讀「收盤快取」條件，一律即時下載；成功後仍會寫入 DB。

    讀取順序：**SQLite（本地）→ MySQL → 台灣官方日線（證交所／櫃買）**；寫入時 SQLite 與 MySQL 皆更新（若啟用）。
    """
    code = normalize_tw_stock_code(ticker)
    if not code:
        logger.warning("無效台股代號：%s", ticker)
        return None

    _ensure_mysql()
    _ensure_sqlite_cache(cfg)

    for suffix in _suffix_order_for_code(code):
        sym = f"{code}{suffix}"

        cached_sqlite = sqlite_quote_load_ohlcv(cfg, sym)
        if cached_sqlite is not None:
            name, df = cached_sqlite
            if _ohlcv_suspicious(code, sym, df):
                logger.warning("SQLite 行情存疑，略過快取改走網路：%s", sym)
            else:
                norm = normalize_quote_ohlcv(df)
                if norm is not None:
                    return QuoteBundle(ticker=sym, name=name, ohlcv=norm.copy())
                logger.warning("SQLite 行情欄位異常，改走網路：%s", sym)

        cached = load_ohlcv_from_db(sym)
        if cached is not None:
            name, df = cached
            if _ohlcv_suspicious(code, sym, df):
                logger.warning("MySQL 行情存疑，略過快取改走網路：%s", sym)
            else:
                norm = normalize_quote_ohlcv(df)
                if norm is not None:
                    return QuoteBundle(ticker=sym, name=name, ohlcv=norm.copy())
                logger.warning("MySQL 行情欄位異常，改走網路：%s", sym)

        raw: Optional[pd.DataFrame] = None
        name = sym
        try:
            got = fetch_tw_daily_ohlcv_for_months(
                sym, code, _period_to_months(cfg.yfinance_period)
            )
            if not got.empty and len(got) >= _MIN_BARS:
                raw = got
                zh, en, display = resolve_names_for_ticker(sym, "")
                name = (display or zh or code or sym).strip() or sym
        except Exception as e:
            logger.info("下載失敗 %s：%s", sym, e)
            continue
        if raw is None or raw.empty:
            if suffix == ".TW" and ".TWO" in _suffix_order_for_code(code):
                logger.warning(
                    "無有效行情 %s，改試上櫃 %s.TWO",
                    sym,
                    code,
                )
            continue
        df = normalize_quote_ohlcv(raw)
        if df is None or df.empty:
            if suffix == ".TW" and ".TWO" in _suffix_order_for_code(code):
                logger.warning(
                    "行情正規化失敗 %s，改試上櫃 %s.TWO",
                    sym,
                    code,
                )
            continue
        if _ohlcv_suspicious(code, sym, df):
            logger.warning("官方日線存疑，略過：%s", sym)
            continue
        sqlite_quote_save_ohlcv(cfg, sym, name, df)
        save_ohlcv_to_mysql(sym, name, df)
        return QuoteBundle(ticker=sym, name=name, ohlcv=df.copy())

    logger.warning("無法取得行情（已試 .TW / .TWO）：%s", code)
    return None

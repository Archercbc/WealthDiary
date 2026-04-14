"""
台股日線行情 MySQL 快取：收盤後（13:30 起）若已有當日收盤列則不再向 yfinance 下載。
啟動時自動建立資料庫與資料表（硬連線設定依專案約定）。
"""
from __future__ import annotations

import logging
from datetime import date, datetime, time
from typing import Optional, Tuple

import pandas as pd
import pymysql
from pymysql.cursors import DictCursor
from zoneinfo import ZoneInfo

logger = logging.getLogger(__name__)

_TZ = ZoneInfo("Asia/Taipei")
_MARKET_CLOSE = time(13, 30)

_DB_KW: dict = {
    "host": "localhost",
    "user": "root",
    "password": "123456",
    "charset": "utf8mb4",
}
_DB_NAME = "stock_monitor"
_MIN_BARS = 65


def _connect_db() -> pymysql.connections.Connection:
    return pymysql.connect(database=_DB_NAME, cursorclass=DictCursor, **_DB_KW)


def _connect_server() -> pymysql.connections.Connection:
    return pymysql.connect(cursorclass=DictCursor, **_DB_KW)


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


def save_ohlcv(ticker: str, name: str, ohlcv: pd.DataFrame) -> None:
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
    收盤後：若已有「今日」收盤列且歷史筆數足夠，回傳 (name, ohlcv)；否則 None。
    """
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
    if last["trade_date"] != today:
        return None

    idx = pd.to_datetime([r["trade_date"] for r in bars])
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
    return name, df


def try_init() -> None:
    ensure_schema()

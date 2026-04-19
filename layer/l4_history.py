"""L4 歷史回填、報酬、IC 校準。"""
from __future__ import annotations

# ─── scan_history_backfill.py ───


import logging
import time
from datetime import date, datetime, timedelta
from typing import Any, Optional

import pandas as pd
import yfinance as yf
from zoneinfo import ZoneInfo

from config import Config
from layer.l1_data import mysql_connection

logger = logging.getLogger(__name__)
_TZ = ZoneInfo("Asia/Taipei")
_YF_PAUSE_SEC = 0.08


def _as_date(v: Any) -> date:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    if hasattr(v, "year"):
        return date(v.year, v.month, v.day)
    return date.fromisoformat(str(v)[:10])


def _norm_yf_df(raw: Any) -> Optional[pd.DataFrame]:
    if raw is None or (hasattr(raw, "empty") and raw.empty):
        return None
    df = raw.copy()
    if isinstance(df.columns, pd.MultiIndex):
        df.columns = df.columns.get_level_values(0)
    if "Close" not in df.columns:
        return None
    return df.sort_index()


def _close_on_or_after(df: pd.DataFrame, target: date) -> Optional[float]:
    s = df["Close"].dropna()
    if s.empty:
        return None
    for idx, val in s.items():
        ts = pd.Timestamp(idx)
        d = ts.tz_localize(None).date() if ts.tzinfo else ts.date()
        if d >= target:
            return float(val)
    return float(s.iloc[-1])


def _yf_close_after_scan_plus_bdays(ticker: str, scan_date: date, n_bdays: int) -> Optional[float]:
    t_target = (pd.Timestamp(scan_date) + pd.offsets.BDay(n_bdays)).date()
    start = t_target - timedelta(days=25)
    end = t_target + timedelta(days=25)
    try:
        raw = yf.download(
            ticker,
            start=str(start),
            end=str(end + timedelta(days=1)),
            progress=False,
            auto_adjust=True,
        )
    except Exception as e:
        logger.debug("yfinance %s：%s", ticker, e)
        return None
    df = _norm_yf_df(raw)
    if df is None:
        return None
    return _close_on_or_after(df, t_target)


def backfill_pending_returns(cfg: Config, *, limit: int = 200) -> int:
    if not getattr(cfg, "scan_history_enabled", True):
        logger.info("SCAN_HISTORY 未啟用，略過回填")
        return 0
    today = datetime.now(_TZ).date()
    try:
        conn = mysql_connection()
    except Exception as e:
        logger.warning("MySQL 連線失敗：%s", e)
        return 0

    with conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, ticker, scan_date, price, return_5d, return_20d
                FROM scan_history
                WHERE (return_5d IS NULL OR return_20d IS NULL)
                  AND scan_date <= %s
                ORDER BY scan_date ASC
                LIMIT %s
                """,
                (today - timedelta(days=3), limit),
            )
            rows = cur.fetchall()

    updated = 0
    for row in rows:
        rid = row["id"]
        ticker = str(row["ticker"])
        scan_date = _as_date(row["scan_date"])
        p0 = row["price"]
        if p0 is None or float(p0) <= 0:
            continue

        t5 = (pd.Timestamp(scan_date) + pd.offsets.BDay(5)).date()
        t20 = (pd.Timestamp(scan_date) + pd.offsets.BDay(20)).date()

        need5 = row.get("return_5d") is None
        need20 = row.get("return_20d") is None

        p5 = None
        r5 = None
        if need5 and today >= t5:
            p5 = _yf_close_after_scan_plus_bdays(ticker, scan_date, 5)
            if p5 is not None:
                r5 = (p5 / float(p0)) - 1.0
            time.sleep(_YF_PAUSE_SEC)

        p20 = None
        r20 = None
        if need20 and today >= t20:
            p20 = _yf_close_after_scan_plus_bdays(ticker, scan_date, 20)
            if p20 is not None:
                r20 = (p20 / float(p0)) - 1.0
            time.sleep(_YF_PAUSE_SEC)

        sets: list[str] = []
        vals: list[Any] = []
        if p5 is not None:
            sets.append("price_5d=%s")
            vals.append(p5)
        if r5 is not None:
            sets.append("return_5d=%s")
            vals.append(r5)
        if p20 is not None:
            sets.append("price_20d=%s")
            vals.append(p20)
        if r20 is not None:
            sets.append("return_20d=%s")
            vals.append(r20)
        if not sets:
            continue

        vals.append(rid)
        try:
            with mysql_connection() as c2:
                with c2.cursor() as u:
                    u.execute(
                        f"UPDATE scan_history SET {', '.join(sets)} WHERE id=%s",
                        vals,
                    )
                c2.commit()
            updated += 1
        except Exception as e:
            logger.warning("更新 id=%s 失敗：%s", rid, e)

    logger.info("scan_history 回填完成：嘗試 %d 筆，實際更新 %d 筆", len(rows), updated)
    return updated


# ─── backfill_signals.py ───


import json
import logging
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

import pandas as pd
import yfinance as yf
from zoneinfo import ZoneInfo

from config import Config
from layer.l1_data import QuoteBundle, normalize_tw_stock_code
from layer.l1_data import ensure_schema, mysql_connection
from layer.l3_signals import analyze
from layer.l3_signals import build_sector_pool

logger = logging.getLogger(__name__)
_TZ = ZoneInfo("Asia/Taipei")
_YF_GAP_SEC = 0.12


def _norm_df(raw: Any) -> Optional[pd.DataFrame]:
    if raw is None or (hasattr(raw, "empty") and raw.empty):
        return None
    df = raw.copy()
    if isinstance(df.columns, pd.MultiIndex):
        df.columns = df.columns.get_level_values(0)
    if "Close" not in df.columns:
        return None
    df = df.sort_index()
    return df


def _load_existing_backfill_keys(conn: Any) -> Set[Tuple[Any, str]]:
    out: Set[Tuple[Any, str]] = set()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT scan_date, ticker FROM scan_history
                WHERE source = 'backfill'
                """
            )
            for row in cur.fetchall():
                out.add((row["scan_date"], str(row["ticker"])))
    except Exception as e:
        logger.warning("讀取既有 backfill 鍵失敗（將仍嘗試寫入）：%s", e)
    return out


def _insert_backfill_row(
    conn: Any,
    *,
    scan_date: Any,
    code: str,
    ticker: str,
    name: str,
    qscore: float,
    st: float,
    sf: float,
    price: float,
    signals: Tuple[str, ...],
) -> None:
    now = datetime.now(timezone.utc)
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO scan_history
            (scan_at, scan_date, code, ticker, name, score, stage_b_score, price,
             signals_json, stage_a_reasons_json, stage_b_notes_json,
             score_tech, score_fund, source)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'backfill')
            """,
            (
                now,
                scan_date,
                code,
                ticker,
                (name or "")[:500],
                float(qscore),
                float(qscore),
                float(price),
                json.dumps(list(signals), ensure_ascii=False),
                json.dumps([], ensure_ascii=False),
                json.dumps(["historical_signal_backfill"], ensure_ascii=False),
                float(st),
                float(sf),
            ),
        )


def backfill_historical_signals(
    cfg: Config,
    pool: Optional[List[str]] = None,
    *,
    lookback_days: int = 90,
) -> int:
    """
    對 pool（預設 build_sector_pool）每支股票下載日線，在過去 lookback_days 個交易日內、
    指標足夠的每個截止日重算 QuantResult（fd=None），寫入 scan_history。
    已存在 (scan_date, ticker, source=backfill) 則略過。
    """
    if not getattr(cfg, "scan_history_enabled", True):
        logger.info("SCAN_HISTORY 未啟用，略過 backfill_signals")
        return 0
    lookback_days = max(10, min(lookback_days, 500))
    codes = pool if pool is not None else build_sector_pool(cfg)
    if not codes:
        logger.warning("母體為空，略過 backfill_signals")
        return 0

    try:
        ensure_schema()
        conn = mysql_connection()
    except Exception as e:
        logger.warning("MySQL 不可用：%s", e)
        return 0

    existing = _load_existing_backfill_keys(conn)
    written = 0
    period = f"{lookback_days + 130}d"

    try:
        for code in codes:
            code = normalize_tw_stock_code(str(code))
            if not code:
                continue
            sym = None
            df_full: Optional[pd.DataFrame] = None
            for suf in (".TW", ".TWO"):
                ticker = f"{code}{suf}"
                try:
                    raw = yf.download(
                        ticker,
                        period=period,
                        progress=False,
                        auto_adjust=True,
                    )
                except Exception as e:
                    logger.debug("yfinance %s：%s", ticker, e)
                    time.sleep(_YF_GAP_SEC)
                    continue
                time.sleep(_YF_GAP_SEC)
                df_full = _norm_df(raw)
                if df_full is not None and len(df_full) >= 65:
                    sym = ticker
                    break

            if df_full is None or sym is None or len(df_full) < 65:
                continue

            last_ts = df_full.index[-1]
            try:
                cut = (pd.Timestamp(last_ts) - pd.tseries.offsets.BDay(lookback_days)).normalize()
            except Exception:
                cut = df_full.index[max(0, len(df_full) - lookback_days - 10)]

            for pos in range(64, len(df_full)):
                ts = df_full.index[pos]
                if pd.Timestamp(ts).normalize() < pd.Timestamp(cut).normalize():
                    continue
                sub = df_full.iloc[: pos + 1].copy()
                bundle = QuoteBundle(ticker=sym, name=code, ohlcv=sub)
                try:
                    q = analyze(cfg, bundle, None)
                except Exception:
                    logger.debug("analyze 失敗 %s @ %s", sym, ts, exc_info=False)
                    continue
                if q is None:
                    continue
                scan_d = pd.Timestamp(ts).tz_localize(None).date()
                key = (scan_d, sym)
                if key in existing:
                    continue
                try:
                    _insert_backfill_row(
                        conn,
                        scan_date=scan_d,
                        code=code,
                        ticker=sym,
                        name=q.name or code,
                        qscore=float(q.score),
                        st=float(q.score_tech),
                        sf=float(q.score_fund),
                        price=float(q.price),
                        signals=q.signals,
                    )
                    conn.commit()
                    existing.add(key)
                    written += 1
                except Exception as e:
                    logger.debug("寫入失敗 %s %s：%s", sym, scan_d, e)
                    try:
                        conn.rollback()
                    except Exception:
                        pass

            logger.info("backfill_signals 進度：%s（%s）已處理，累計寫入 %d 筆", code, sym, written)

    finally:
        try:
            conn.close()
        except Exception:
            pass

    logger.info("backfill_signals 完成：新寫入 %d 筆", written)
    return written


# ─── ic_calibration.py ───


import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

import pandas as pd

from config import Config
from layer.l3_signals import load_ic_weights
from layer.l1_data import mysql_connection

logger = logging.getLogger(__name__)


def run_ic_calibration(cfg: Config, *, min_samples: int = 200) -> Dict[str, Any]:
    """
    需 MySQL scan_history 已回填 return_5d；score_tech／score_fund 欄位可為 NULL（僅用 score）。
    """
    out: Dict[str, Any] = {"ok": False}
    try:
        conn = mysql_connection()
    except Exception as e:
        out["error"] = str(e)
        logger.warning("IC 校準：MySQL 不可用：%s", e)
        return out

    try:
        df = pd.read_sql(
            """
            SELECT score, score_tech, score_fund, return_5d
            FROM scan_history
            WHERE return_5d IS NOT NULL
            """,
            conn,
        )
    finally:
        try:
            conn.close()
        except Exception:
            pass

    df = df.dropna(subset=["return_5d"])
    df = df[df["score"].notna()]
    n = len(df)
    if n < min_samples:
        msg = f"樣本不足：{n}（至少需要 {min_samples}）"
        logger.warning("IC 校準：%s", msg)
        out["error"] = msg
        out["samples"] = n
        return out

    r = df["return_5d"].astype(float)
    ic_total = df["score"].astype(float).corr(r, method="spearman")
    ic_tech = (
        df["score_tech"].astype(float).corr(r, method="spearman")
        if df["score_tech"].notna().any()
        else float("nan")
    )
    ic_fund = (
        df["score_fund"].astype(float).corr(r, method="spearman")
        if df["score_fund"].notna().any()
        else float("nan")
    )

    stamp = datetime.now(timezone.utc).isoformat()
    meta = {
        "calibrated_at_utc": stamp,
        "samples": int(n),
        "rank_ic_score_vs_return_5d": None if pd.isna(ic_total) else round(float(ic_total), 4),
        "rank_ic_score_tech_vs_return_5d": None if pd.isna(ic_tech) else round(float(ic_tech), 4),
        "rank_ic_score_fund_vs_return_5d": None if pd.isna(ic_fund) else round(float(ic_fund), 4),
        "note": "Phase1 代理：以歷史分數對 return_5d；非單因子 mom/rsi IC。",
    }

    logger.info(
        "IC 校準：樣本 %d｜score→r5d %.4f｜tech→r5d %.4f｜fund→r5d %.4f",
        n,
        meta["rank_ic_score_vs_return_5d"] or 0.0,
        meta["rank_ic_score_tech_vs_return_5d"] or 0.0,
        meta["rank_ic_score_fund_vs_return_5d"] or 0.0,
    )

    base = load_ic_weights(cfg)
    tech_ref = ic_tech if ic_tech == ic_tech else ic_total
    scale = 1.0
    if tech_ref == tech_ref and tech_ref > 0.05:
        scale = 1.0 + min(float(tech_ref), 0.15)
    elif tech_ref == tech_ref and tech_ref < 0:
        scale = max(0.5, 1.0 + float(tech_ref))

    merged: Dict[str, float] = {}
    for k, v in base.items():
        if k.startswith("_"):
            continue
        merged[k] = round(float(v) * scale, 6)

    ssum = sum(merged.values())
    if ssum > 0:
        merged = {k: round(v / ssum, 6) for k, v in merged.items()}

    path = Path(cfg.factor_ic_weights_path)
    if not path.is_absolute():
        path = Path.cwd() / path
    path.parent.mkdir(parents=True, exist_ok=True)

    payload: Dict[str, Any] = dict(merged)
    payload["_ic_calibration"] = meta

    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    logger.info("已寫入 IC 權重與校準摘要：%s", path)

    out.update({"ok": True, **meta, "weights_path": str(path)})
    return out

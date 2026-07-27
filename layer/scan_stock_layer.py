"""ETF 驅動掃描：從 ETF 持股池做兩階段技術面篩選。已移除全市場掃描、IC Factor Zoo。"""
from __future__ import annotations

import json
import logging
import math
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd

from config import Config
from layer.l1_data import fetch_quote, insert_scan_history_for_candidates
from layer.l2_intel import (
    FundamentalData,
    fetch_bwibbu_all_index,
    fetch_chip_data,
    fetch_fundamental,
    is_tw_etf,
)
from layer.market_layer import MarketState, get_market_state
from layer.simple_scoring import SimpleScore, score_simple_candidate
from layer.signals_stock_layer import QuantResult, analyze, build_indicator_frame

logger = logging.getLogger(__name__)

# 關卡：成交量須達 20 日均量的倍率
_GATE_VOL_RATIO = 1.15


# ─── 掃描母體：ETF 優先 ──────────────────────────────────────────────────


def build_scan_pool(cfg: Config) -> List[str]:
    """
    依 SCAN_POOL_MODE 決定掃描母體：
      etf_only  → ETF 持股 + MARKET_SCAN 手動補充（預設）
      etf_mix   → ETF 持股 + SECTOR_KEYWORDS 產業池合併
      market    → 原全市場 SECTOR_KEYWORDS 產業掃描（較慢）
    """
    mode = getattr(cfg, "scan_pool_mode", "etf_only").lower()
    manual = list(cfg.market_scan_pool)
    etf_codes: List[str] = []

    # ETF 持股來源
    fund_codes = list(getattr(cfg, "etf_fund_codes", ()))
    if fund_codes and mode in ("etf_only", "etf_mix"):
        try:
            from layer.etf_portfolio import get_etf_stock_codes
            min_w = float(getattr(cfg, "etf_min_weight_pct", 0.0))
            etf_codes = get_etf_stock_codes(cfg, fund_codes, min_weight_pct=min_w)
            logger.info(
                "ETF 持股池（%s）：%d 檔（min_weight=%.2f%%）",
                ",".join(fund_codes), len(etf_codes), min_w,
            )
        except Exception as e:
            logger.warning("取得 ETF 持股失敗，降級為手動清單：%s", e)

    # 產業關鍵字來源（etf_mix / market 模式）
    sector_codes: List[str] = []
    if mode in ("etf_mix", "market") and getattr(cfg, "sector_keywords", ()):
        sector_codes = _build_sector_pool_from_keywords(cfg.sector_keywords)

    watchlist_codes = list(getattr(cfg, "watchlist", ()))
    combined = list(dict.fromkeys(etf_codes + sector_codes + manual + watchlist_codes))
    if not combined:
        logger.warning(
            "掃描母體為空！請設定 ETF_FUND_CODES 或 MARKET_SCAN（目前模式：%s）", mode
        )
    else:
        logger.info("掃描母體：%d 檔（模式=%s）", len(combined), mode)
    return combined


def _build_sector_pool_from_keywords(keywords: Tuple[str, ...]) -> List[str]:
    """依產業關鍵字從 TWSE/TPEx 建立股票清單（etf_mix/market 模式用）。"""
    import urllib.request

    _TWSE_CO_LIST = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L"
    _TPEX_CO_LIST = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"

    def _fetch(url: str) -> list:
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=30) as r:
                data = json.loads(r.read().decode("utf-8"))
            return data if isinstance(data, list) else []
        except Exception as e:
            logger.warning("產業清單擷取失敗（%s）：%s", url, e)
            return []

    from core.tw_industry_map import industry_zh_from_code

    codes: List[str] = []
    for co in _fetch(_TWSE_CO_LIST) + _fetch(_TPEX_CO_LIST):
        code = str(
            co.get("公司代號") or co.get("SecuritiesCompanyCode") or co.get("stockCode") or ""
        ).strip()
        if not code or not code.isdigit():
            continue
        ind_code = co.get("產業別") or co.get("SecuritiesIndustryCode")
        ind_zh = industry_zh_from_code(ind_code) if ind_code else ""
        ind_zh = ind_zh or str(co.get("Industry") or "")
        names = (
            str(co.get("公司簡稱") or co.get("CompanyAbbreviation") or "")
            + str(co.get("公司名稱") or co.get("CompanyName") or "")
        )
        blob = ind_zh + names
        if any(kw in blob for kw in keywords):
            codes.append(code)

    codes = list(dict.fromkeys(codes))
    logger.info("產業關鍵字篩選：%d 檔", len(codes))
    return codes


# 兼容舊 import（pipeline.py 引用 build_sector_pool）
build_sector_pool = build_scan_pool


# ─── Stage A/B 篩選邏輯（保留，僅對 ETF 持股池使用）──────────────────────


@dataclass
class ScanCandidate:
    code: str
    ticker: str
    name: str
    stage_a_pass: bool
    stage_a_reasons: List[str] = field(default_factory=list)
    stage_b_score: float = 0.0
    stage_b_notes: List[str] = field(default_factory=list)
    q: Optional[QuantResult] = None
    q_stage_a: Optional[QuantResult] = None
    # ETF 持股訊號（選填）
    etf_signal_type: str = ""          # new_entry / increased / consecutive_increase
    etf_weight_pct: float = 0.0
    etf_weight_delta: float = 0.0
    etf_consecutive_days: int = 0
    simple_score: Optional[SimpleScore] = None


def _stage_a_pass(cfg: Config, q: QuantResult) -> tuple[bool, List[str]]:
    """RSI > 82 排除；75–82 需量比 ≥ 1.5 才放行。"""
    reasons: List[str] = []
    if cfg.use_simple_mode:
        ma5 = float(q.extra.get("ma5") or 0.0)
        ma10 = float(q.extra.get("ma10") or 0.0)
        ma20 = float(q.extra.get("ma20") or 0.0)
        ma60 = float(q.extra.get("ma60") or 0.0)
        dragon = all(v > 0 for v in (ma5, ma10, ma20, ma60)) and (
            q.price > ma5 and q.price > ma10 and q.price > ma20 and q.price > ma60
        )
        trend_ok = ma20 > 0 and ma60 > 0 and q.price > ma20 and q.price > ma60
        ma_turn = (ma5 > ma10) or (ma5 > ma20)
        vol_ok = q.vol_ratio >= cfg.stage_a_min_vol_ratio
        if dragon:
            reasons.append("四海遊龍")
        if ma_turn:
            reasons.append("MA5 轉強")
        if vol_ok:
            reasons.append(f"量比 {q.vol_ratio:.2f}")
        return ((dragon or trend_ok) and ma_turn and vol_ok), reasons

    if q.rsi > 82:
        return False, ["RSI>82極度超熱排除"]

    rsi_hot = 75 < q.rsi <= 82
    ok_score_vol = q.score >= cfg.stage_a_min_score and q.vol_ratio >= cfg.stage_a_min_vol_ratio
    if ok_score_vol:
        reasons.append(f"分數≥{cfg.stage_a_min_score}且量比≥{cfg.stage_a_min_vol_ratio}")

    ok_pattern = "四海遊龍" in q.signals and "量價齊揚" in q.signals
    if ok_pattern:
        reasons.append("四海遊龍+量價齊揚")

    ok_rsi_band = 50.0 <= q.rsi <= 70.0
    passed = ok_score_vol or ok_pattern

    if rsi_hot:
        if q.vol_ratio >= 1.5:
            reasons.append(f"RSI熱區{q.rsi:.0f}但量比{q.vol_ratio:.1f}x放量確認")
        else:
            return False, [f"RSI>{75}({q.rsi:.0f})且無爆量確認，排除"]

    if passed and ok_rsi_band:
        reasons.append("RSI50~70（加分脈絡）")

    return passed, reasons


def _ma60_rising(df: pd.DataFrame) -> bool:
    if len(df) < 10:
        return False
    return float(df["MA60"].iloc[-1]) > float(df["MA60"].iloc[-6])


def _stage_b_adjust(
    cfg: Config,
    q: QuantResult,
    fd: Optional[FundamentalData],
    df: pd.DataFrame,
    etf_signal_type: str = "",
    etf_consecutive_days: int = 0,
) -> tuple[float, List[str]]:
    s = float(q.score)
    notes: List[str] = []

    # ETF 經理人訊號加分
    if etf_signal_type == "new_entry":
        s += 12.0
        notes.append("ETF 經理人新建倉++")
    elif etf_signal_type == "consecutive_increase":
        bonus = min(15.0, 5.0 * etf_consecutive_days)
        s += bonus
        notes.append(f"ETF 連續加碼 {etf_consecutive_days} 日+{bonus:.0f}")
    elif etf_signal_type == "increased":
        s += 6.0
        notes.append("ETF 加碼+")

    if _ma60_rising(df):
        s += cfg.stage_b_ma60_bonus
        notes.append("MA60上升+")
    else:
        s -= cfg.stage_b_ma60_penalty
        notes.append("MA60未上揚-")

    try:
        wh = float(q.extra.get("week52_high") or 0)
        if wh > 0 and q.price / wh >= cfg.stage_b_near_52w_ratio:
            s -= cfg.stage_b_near_52w_penalty
            notes.append("近52週高追價風險-")
    except (TypeError, ValueError, ZeroDivisionError):
        pass

    # 基本面：PE 過熱扣分（僅個股）
    if fd and not is_tw_etf(q.ticker):
        pe = fd.pe_trailing
        if pe is not None:
            if pe >= cfg.stage_b_pe_extreme:
                s -= cfg.stage_b_pe_extreme_penalty
                notes.append(f"PE≥{cfg.stage_b_pe_extreme}-")
            elif pe > cfg.stage_b_pe_high:
                s -= cfg.stage_b_pe_high_penalty
                notes.append(f"PE>{cfg.stage_b_pe_high}-")
        eps = fd.eps_trailing
        if eps is not None and eps < 0:
            s -= cfg.stage_b_eps_negative_penalty
            notes.append("EPS_TTM負-")

    # 技術面加分：爆量、布林突破、新高、連紅
    if len(df) >= 61:
        vma60 = float(df["Volume"].rolling(60).mean().iloc[-1])
        v_now = float(df["Volume"].iloc[-1])
        if vma60 > 0:
            vr60 = v_now / vma60
            if vr60 >= 3.0:
                s += 12.0
                notes.append(f"60日量比{vr60:.1f}x異常爆量++")
            elif vr60 >= 2.0:
                s += 7.0
                notes.append(f"60日量比{vr60:.1f}x大量+")

    bb_up = float(df["BB_UP"].iloc[-1]) if "BB_UP" in df.columns else 0.0
    close_now = float(df["Close"].iloc[-1])
    if bb_up > 0 and close_now > bb_up:
        s += 8.0
        notes.append("突破布林上軌++")

    if len(df) >= 21:
        high_20d = float(df["High"].iloc[-21:-1].max())
        if high_20d > 0 and close_now > high_20d:
            s += 6.0
            notes.append("創20日新高+")

    if len(df) >= 4:
        closes = [float(df["Close"].iloc[i]) for i in (-4, -3, -2, -1)]
        vols = [float(df["Volume"].iloc[i]) for i in (-4, -3, -2, -1)]
        consecutive_up = all(closes[i + 1] > closes[i] for i in range(3))
        vol_increasing = all(vols[i + 1] > vols[i] for i in range(3))
        if consecutive_up and vol_increasing:
            s += 10.0
            notes.append("量價連三升++")
        elif consecutive_up:
            s += 4.0
            notes.append("連三日收紅+")

    return s, notes


def _stage_a_worker(cfg: Config, code: str) -> Optional[Dict[str, Any]]:
    try:
        bundle = fetch_quote(cfg, code)
        if bundle is None:
            return None
        df0 = build_indicator_frame(bundle, cfg=cfg)
        if df0 is None:
            return None
        q_a = analyze(cfg, bundle, None)
        if q_a is None:
            return None
        ok, rs = _stage_a_pass(cfg, q_a)
        if not ok:
            return None
        return {"code": code, "bundle": bundle, "df0": df0, "q_a": q_a, "reasons": rs}
    except Exception:
        logger.exception("Stage A 失敗：%s", code)
        return None


def _stage_b_worker(
    cfg: Config,
    item: Dict[str, Any],
    twse_by_code: Dict[str, dict],
    etf_signals_by_code: Dict[str, Dict[str, Any]],
    market_state: Optional[MarketState] = None,
) -> Optional[ScanCandidate]:
    code = item["code"]
    bundle = item["bundle"]
    df0 = item["df0"]
    q_a = item["q_a"]
    rs = item["reasons"]
    try:
        row = twse_by_code.get(code) if twse_by_code else None
        fd = None
        if not cfg.use_simple_mode:
            try:
                fd = fetch_fundamental(cfg, bundle.ticker, twse_row=row)
            except Exception:
                logger.warning("Stage B 基本面擷取失敗：%s", bundle.ticker, exc_info=False)

        q_b = analyze(cfg, bundle, fd)
        if q_b is None:
            return None

        if cfg.use_simple_mode:
            chip = fetch_chip_data(q_b.ticker) if cfg.chip_data_enabled else None
            ms = market_state or get_market_state(cfg)
            simple_score = score_simple_candidate(q_b, ms, chip)
            name = q_b.name_zh or q_b.name
            return ScanCandidate(
                code=code,
                ticker=q_b.ticker,
                name=name,
                stage_a_pass=True,
                stage_a_reasons=rs,
                stage_b_score=float(simple_score.total_score),
                stage_b_notes=[
                    f"大盤{simple_score.market_score}",
                    f"美股{simple_score.us_score}",
                    f"均線{simple_score.ma_score}",
                    f"量能{simple_score.volume_score}",
                    f"籌碼{simple_score.chip_score}",
                ],
                q=q_b,
                q_stage_a=q_a,
                simple_score=simple_score,
            )

        sig = etf_signals_by_code.get(code, {})
        adj, notes_b = _stage_b_adjust(
            cfg, q_b, fd, df0,
            etf_signal_type=sig.get("signal_type", ""),
            etf_consecutive_days=int(sig.get("consecutive_days", 0)),
        )
        name = q_b.name_zh or q_b.name
        return ScanCandidate(
            code=code,
            ticker=q_b.ticker,
            name=name,
            stage_a_pass=True,
            stage_a_reasons=rs,
            stage_b_score=adj,
            stage_b_notes=notes_b,
            q=q_b,
            q_stage_a=q_a,
            etf_signal_type=sig.get("signal_type", ""),
            etf_weight_pct=float(sig.get("weight_pct", 0.0)),
            etf_weight_delta=float(sig.get("weight_delta", 0.0)),
            etf_consecutive_days=int(sig.get("consecutive_days", 0)),
        )
    except Exception:
        logger.exception("Stage B 失敗：%s", code)
        return None


def run_two_stage_scan(cfg: Config) -> List[ScanCandidate]:
    """ETF 持股池 → Stage A 技術粗篩 → Stage B 精篩（含 ETF 訊號加分）。"""
    pool = build_scan_pool(cfg)
    if not pool:
        return []

    # 載入 ETF 訊號（用於 Stage B 加分）
    etf_signals_by_code: Dict[str, Dict[str, Any]] = {}
    fund_codes = list(getattr(cfg, "etf_fund_codes", ()))
    if fund_codes:
        try:
            from layer.etf_signal_layer import get_etf_buy_signals
            for fc in fund_codes:
                for sig in get_etf_buy_signals(cfg, fc):
                    code = sig["code"]
                    # 若同代號出現在多個 ETF，取訊號較強者
                    if code not in etf_signals_by_code or (
                        sig.get("consecutive_days", 0)
                        > etf_signals_by_code[code].get("consecutive_days", 0)
                    ):
                        etf_signals_by_code[code] = sig
        except Exception as e:
            logger.warning("取得 ETF 買入訊號失敗：%s", e)

    n_a = max(1, min(cfg.scan_stage_a_workers, 64))
    n_b = max(1, min(cfg.scan_stage_b_workers, 32))
    market_state = get_market_state(cfg) if cfg.use_simple_mode else None

    stage_a_hits_raw: List[Dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=n_a) as ex:
        futs = [ex.submit(_stage_a_worker, cfg, code) for code in pool]
        for fut in as_completed(futs):
            r = fut.result()
            if r is not None:
                stage_a_hits_raw.append(r)

    logger.info(
        "Stage A：母體 %d → 命中 %d（workers=%d）",
        len(pool), len(stage_a_hits_raw), n_a,
    )

    twse_by_code = {} if cfg.use_simple_mode else fetch_bwibbu_all_index()

    stage_b_results: List[ScanCandidate] = []
    with ThreadPoolExecutor(max_workers=n_b) as ex:
        futs = [
            ex.submit(_stage_b_worker, cfg, item, twse_by_code, etf_signals_by_code, market_state)
            for item in stage_a_hits_raw
        ]
        for fut in as_completed(futs):
            c = fut.result()
            if c is not None:
                stage_b_results.append(c)

    stage_b_results.sort(key=lambda x: -x.stage_b_score)
    top = stage_b_results[: cfg.scan_top_n]
    logger.info(
        "兩階段掃描：A命中 %d → B完成 %d → 取前 %d 名",
        len(stage_a_hits_raw), len(stage_b_results), len(top),
    )
    return top


def scan_market_candidates(cfg: Config) -> List[str]:
    return candidates_to_codes(run_two_stage_scan(cfg))


def write_candidates_jsonl(cfg: Config, candidates: List[ScanCandidate]) -> Path:
    root = Path(cfg.analysis_output_dir)
    root.mkdir(parents=True, exist_ok=True)
    path = root / "candidates.jsonl"
    stamp = datetime.now(timezone.utc).isoformat()
    lines: List[str] = []
    for i, c in enumerate(candidates, start=1):
        if c.q is None:
            continue
        q = c.q
        rec = {
            "saved_at": stamp,
            "rank": i,
            "code": c.code,
            "ticker": c.ticker,
            "name": c.name,
            "stage_b_rank_score": round(c.stage_b_score, 2),
            "total_0_100": q.score,
            "technical_0_75": q.score_tech,
            "fundamental_0_25": q.score_fund,
            "rsi": q.rsi,
            "vol_ratio": q.vol_ratio,
            "price": q.price,
            "stage_a_reasons": c.stage_a_reasons,
            "stage_b_notes": c.stage_b_notes,
            "signals": list(q.signals),
            "etf_signal_type": c.etf_signal_type,
            "etf_weight_pct": c.etf_weight_pct,
            "etf_weight_delta": c.etf_weight_delta,
            "etf_consecutive_days": c.etf_consecutive_days,
        }
        if c.simple_score is not None:
            rec["simple_score"] = {
                "total": c.simple_score.total_score,
                "market": c.simple_score.market_score,
                "us": c.simple_score.us_score,
                "ma": c.simple_score.ma_score,
                "volume": c.simple_score.volume_score,
                "chip": c.simple_score.chip_score,
                "type": c.simple_score.stock_type,
                "ma_label": c.simple_score.ma_label,
                "volume_label": c.simple_score.volume_label,
                "chip_label": c.simple_score.chip_label,
                "conclusion": c.simple_score.conclusion,
            }
        lines.append(json.dumps(rec, ensure_ascii=False, default=str))
    path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    logger.info("已寫入候選池：%s（%d 筆）", path, len(lines))
    insert_scan_history_for_candidates(cfg, candidates)
    return path


def candidates_to_codes(candidates: List[ScanCandidate]) -> List[str]:
    return [c.code for c in candidates if c.q is not None]

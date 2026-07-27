"""
主流程：ETF 持股更新 → 持股異動推播 → 技術篩選 → 深度 AI → 持倉/關注快照。
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Dict, FrozenSet, Optional, Tuple

from config import Config
from integration.notion_layer import PortfolioEntry, read_portfolio
from core.ai_stack import generate_analysis, build_reasoning_states
from layer.l1_data import fetch_quote
from layer.l2_intel import fetch_chip_data, fetch_fundamental, fetch_news
from integration.notify import (
    format_quant_snapshot_block,
    format_report_message,
    send_market_scan_leaderboard,
    send_raw_text,
)
from layer.scan_stock_layer import run_two_stage_scan, write_candidates_jsonl
from layer.signals_stock_layer import analyze, effective_ai_score_threshold
from layer.l5_runtime import publish

from .analysis_types import AnalysisMode

logger = logging.getLogger(__name__)

PortfolioSnapshot = Tuple[Tuple[str, ...], Dict[str, PortfolioEntry]]


def _resolve_modes_and_entry(
    cfg: Config,
    code: str,
    *,
    portfolio: Optional[PortfolioSnapshot] = None,
) -> tuple[FrozenSet[AnalysisMode], Optional[PortfolioEntry]]:
    if portfolio is None:
        notion_pf_codes, pf_entries = read_portfolio(cfg)
    else:
        notion_pf_codes, pf_entries = portfolio
    codes_set = set(notion_pf_codes) if notion_pf_codes else set(cfg.portfolio)
    if code in codes_set:
        return frozenset({"portfolio"}), pf_entries.get(code)
    return frozenset({"watchlist"}), None


def _label_for_modes(modes: FrozenSet[AnalysisMode]) -> str:
    if modes == frozenset({"watchlist", "portfolio"}):
        return "【關注+持倉】"
    if "portfolio" in modes:
        return "【持倉】"
    return "【關注】"


def _run_ticker(
    cfg: Config,
    ticker: str,
    modes: FrozenSet[AnalysisMode],
    *,
    from_market_scan: bool = False,
    entry: Optional[PortfolioEntry] = None,
    send_telegram: bool = True,
    recommend_rank: Optional[int] = None,
    force_scan_ai: bool = False,
    run_ai: bool = True,
    force_ai: bool = False,
) -> Optional[str]:
    label = _label_for_modes(modes)

    bundle = fetch_quote(cfg, ticker)
    if bundle is None:
        logger.warning("%s 無法取得行情，略過：%s", label, ticker)
        return None

    resolved = bundle.ticker

    fd = None
    if not cfg.use_simple_mode:
        try:
            fd = fetch_fundamental(cfg, resolved)
        except Exception:
            logger.warning("%s 基本面擷取失敗，降級純技術：%s", label, resolved)

    q = analyze(cfg, bundle, fd)
    if q is None:
        logger.warning("%s 資料不足，略過：%s", label, resolved)
        return None

    logger.info(
        "%s [%s] 技術%.0f + 基本面%.0f = 總分%.0f | %s",
        label, q.ticker, q.score_tech, q.score_fund, q.score, q.status_text,
    )

    news = (
        fetch_news(resolved, company_name=(q.name_zh or q.name), cfg=cfg)
        if cfg.ai_enabled and cfg.news_enabled else []
    )
    chip = fetch_chip_data(resolved) if cfg.chip_data_enabled else None

    avg_cost: Optional[float] = None
    shares: Optional[float] = None
    if entry is not None:
        avg_cost = entry.avg_cost
        shares = entry.shares

    trader_snap = None
    if not cfg.use_simple_mode:
        trader_snap = build_reasoning_states(
            q,
            modes,
            chip=chip,
            fundamental=fd,
            portfolio_avg_cost=avg_cost,
            from_market_scan=from_market_scan,
            cfg=cfg,
        )

    is_holding = "portfolio" in modes
    analysis = None
    run_ai = bool(run_ai and cfg.ai_enabled)
    if not run_ai:
        logger.info("%s 量化快照（略過 AI）：%s", label, q.ticker)
    elif force_ai or force_scan_ai:
        try:
            analysis = generate_analysis(
                cfg, q,
                modes=modes,
                from_market_scan=from_market_scan,
                news=news,
                chip=chip,
                portfolio_avg_cost=avg_cost,
                portfolio_shares=shares,
                fundamental=fd,
                recommend_rank=recommend_rank,
            )
        except Exception:
            logger.exception("%s AI 分析失敗：%s", label, q.ticker)
    elif q.pass_ai:
        try:
            analysis = generate_analysis(
                cfg, q,
                modes=modes,
                from_market_scan=from_market_scan,
                news=news,
                chip=chip,
                portfolio_avg_cost=avg_cost,
                portfolio_shares=shares,
                fundamental=fd,
                recommend_rank=recommend_rank,
            )
        except Exception:
            logger.exception("%s AI 分析失敗：%s", label, q.ticker)
    else:
        logger.info(
            "%s 分數未達門檻 %.0f（得分 %.0f），略過 AI：%s",
            label, effective_ai_score_threshold(cfg), q.score, q.ticker,
        )

    meta = {
        "modes": sorted(modes),
        "from_market_scan": from_market_scan,
        "quant_only": not run_ai,
        "portfolio_avg_cost": avg_cost,
    }
    publish(
        cfg, q, analysis, meta,
        send_telegram=send_telegram,
        trader_snapshot=trader_snap,
        recommend_rank=recommend_rank,
    )
    if not run_ai:
        return format_quant_snapshot_block(
            q, avg_cost=avg_cost,
            label="持倉" if is_holding else "關注",
            cfg=cfg,
        )
    return format_report_message(
        q, analysis, meta=meta,
        trader_snapshot=trader_snap,
        recommend_rank=recommend_rank,
    )


def run_pipeline(cfg: Config) -> None:
    # ── Step 1：ETF 持股更新 + 異動推播 ──────────────────────────────
    fund_codes = list(getattr(cfg, "etf_fund_codes", ()))
    if fund_codes:
        try:
            from layer.etf_portfolio import refresh_etf_holdings
            from layer.etf_signal_layer import (
                compute_holdings_delta,
                format_delta_for_telegram,
                format_holdings_table_for_telegram,
            )
            for fc in fund_codes:
                record_date, holdings = refresh_etf_holdings(cfg, fc)
                # 推播持股清單（首次或每日）
                if holdings and cfg.etf_delta_notify:
                    table_msg = format_holdings_table_for_telegram(
                        holdings, fc, record_date, top_n=15
                    )
                    send_raw_text(cfg, table_msg)
                # 推播異動 delta
                if cfg.etf_delta_notify:
                    delta = compute_holdings_delta(cfg, fc)
                    if delta and delta.has_changes:
                        delta_msg = format_delta_for_telegram(delta)
                        send_raw_text(cfg, delta_msg)
        except Exception:
            logger.exception("ETF 持股更新失敗，繼續掃描流程")

    # ── Step 2：ETF 持股池技術篩選 ────────────────────────────────────
    notion_pf_codes, pf_entries = read_portfolio(cfg)
    pf_codes = notion_pf_codes if notion_pf_codes else cfg.portfolio
    wl_codes = cfg.watchlist

    scan_records = run_two_stage_scan(cfg)
    write_candidates_jsonl(cfg, scan_records)
    send_market_scan_leaderboard(cfg, scan_records)

    pf_set = set(pf_codes)
    wl_set = set(wl_codes)

    # ── Step 3：候選前 K 檔深度 AI ───────────────────────────────────
    with_q = [r for r in scan_records if r.q is not None]
    scan_ai_picks: list = []
    if cfg.ai_enabled:
        max_ai = max(1, cfg.ai_max_per_run, cfg.scan_top_ai_min)
        seen_codes: set[str] = set()
        for r in with_q:
            if r.code in pf_set or r.code in wl_set:
                continue
            if len(scan_ai_picks) >= max_ai:
                break
            scan_ai_picks.append(r)
            seen_codes.add(r.code)
        if len(scan_ai_picks) < max_ai:
            for r in with_q:
                if len(scan_ai_picks) >= max_ai:
                    break
                if r.code in seen_codes:
                    continue
                scan_ai_picks.append(r)
                seen_codes.add(r.code)

    rank_by_code = {rec.code: i + 1 for i, rec in enumerate(with_q)}
    if scan_ai_picks:
        logger.info(
            "=== 候選池深度 AI：%d 檔（至少前 %d 名，上限=%d）===",
            len(scan_ai_picks), cfg.scan_top_ai_min, max_ai,
        )
    for rec in scan_ai_picks:
        _run_ticker(
            cfg, rec.code,
            frozenset({"watchlist"}),
            from_market_scan=True,
            recommend_rank=rank_by_code.get(rec.code),
            force_scan_ai=True,
            run_ai=True,
            force_ai=False,
        )

    # ── Step 4：持倉 / 關注量化快照 ──────────────────────────────────
    logger.info("=== 持倉/關注快照：持倉 %d + 關注 %d ===", len(pf_set), len(wl_set))
    pf_chunks: list[str] = []
    for ticker in sorted(pf_set):
        entry = pf_entries.get(ticker)
        t = _run_ticker(
            cfg, ticker, frozenset({"portfolio"}),
            entry=entry, run_ai=False, send_telegram=False,
        )
        if t:
            pf_chunks.append(t)

    wl_chunks: list[str] = []
    for ticker in sorted(wl_set - pf_set):
        t = _run_ticker(
            cfg, ticker, frozenset({"watchlist"}),
            run_ai=False, send_telegram=False,
        )
        if t:
            wl_chunks.append(t)

    if pf_chunks:
        send_raw_text(
            cfg,
            "📌 持倉量化快照（無 AI；單檔計畫請用 /my_stock 代號）\n\n"
            + "\n\n---\n\n".join(pf_chunks),
        )
    if wl_chunks:
        send_raw_text(
            cfg,
            "📌 關注量化快照（無 AI；單檔請用 /analyze 代號）\n\n"
            + "\n\n---\n\n".join(wl_chunks),
        )

    logger.info("=== 掃描結束 ===")


# ─── Telegram Bot 指令 ─────────────────────────────────────────────────────


def cmd_market_scan_codes(cfg: Config) -> str:
    from layer.scan_stock_layer import scan_market_candidates
    hits = scan_market_candidates(cfg)
    if not hits:
        return "市場掃描：無命中（請確認 ETF_FUND_CODES 或 MARKET_SCAN 設定）。"
    return "今日掃描命中 Top {}：{}".format(len(hits), ", ".join(hits))


def cmd_etf_holdings(cfg: Config, fund_code: str = "") -> str:
    """查詢 ETF 最新持股清單（/etf 或 /etf 49YTW）。"""
    fc = fund_code.strip() or (list(cfg.etf_fund_codes)[0] if cfg.etf_fund_codes else "49YTW")
    try:
        from layer.etf_portfolio import refresh_etf_holdings
        from layer.etf_signal_layer import format_holdings_table_for_telegram
        record_date, holdings = refresh_etf_holdings(cfg, fc)
        if not holdings:
            return f"ETF {fc} 無持股資料。"
        return format_holdings_table_for_telegram(holdings, fc, record_date, top_n=20)
    except Exception as e:
        return f"取得 ETF 持股失敗：{e}"


def cmd_etf_delta(cfg: Config, fund_code: str = "") -> str:
    """查詢 ETF 最新持股異動（/etf_delta）。"""
    fc = fund_code.strip() or (list(cfg.etf_fund_codes)[0] if cfg.etf_fund_codes else "49YTW")
    try:
        from layer.etf_signal_layer import compute_holdings_delta, format_delta_for_telegram
        delta = compute_holdings_delta(cfg, fc)
        if delta is None:
            return f"ETF {fc} 尚無法計算異動（需至少兩天的資料）。"
        if not delta.has_changes:
            return f"ETF {fc} 今日（{delta.today_date}）無顯著持股異動。"
        return format_delta_for_telegram(delta)
    except Exception as e:
        return f"計算 ETF 異動失敗：{e}"


def cmd_analyze_ticker(
    cfg: Config,
    code: str,
    *,
    modes: Optional[FrozenSet[AnalysisMode]] = None,
    send_telegram: bool = False,
    portfolio: Optional[PortfolioSnapshot] = None,
) -> str:
    if modes is not None:
        ms = modes
        entry: Optional[PortfolioEntry] = None
        if "portfolio" in ms:
            _, pf_entries = portfolio if portfolio is not None else read_portfolio(cfg)
            entry = pf_entries.get(code)
    else:
        ms, entry = _resolve_modes_and_entry(cfg, code, portfolio=portfolio)
    force_ai = "portfolio" not in ms
    text = _run_ticker(
        cfg, code, ms,
        entry=entry,
        send_telegram=send_telegram,
        run_ai=True,
        force_ai=force_ai,
    )
    return text or f"無法分析 {code}（無行情或資料不足）。"


def cmd_portfolio_quant_summary(
    cfg: Config,
    *,
    send_telegram: bool = False,
    portfolio: Optional[PortfolioSnapshot] = None,
) -> str:
    if portfolio is None:
        notion_pf_codes, pf_entries = read_portfolio(cfg)
    else:
        notion_pf_codes, pf_entries = portfolio
    codes = list(notion_pf_codes) if notion_pf_codes else list(cfg.portfolio)
    if not codes:
        return "持倉：未設定 Notion 持股或 .env PORTFOLIO。"
    chunks: list[str] = []
    for c in codes:
        entry = pf_entries.get(c)
        t = _run_ticker(
            cfg, c, frozenset({"portfolio"}),
            entry=entry, run_ai=False, send_telegram=send_telegram,
        )
        if t:
            chunks.append(t)
    return "\n\n---\n\n".join(chunks) if chunks else "持倉量化快照無結果。"


def cmd_portfolio_reports(cfg: Config, *, send_telegram: bool = False) -> str:
    return cmd_portfolio_quant_summary(cfg, send_telegram=send_telegram)


def cmd_watchlist_quant_summary(cfg: Config, *, send_telegram: bool = False) -> str:
    codes = list(cfg.watchlist)
    if not codes:
        return "關注清單：請在 .env 設定 WATCHLIST。"
    chunks: list[str] = []
    for c in codes:
        t = _run_ticker(
            cfg, c, frozenset({"watchlist"}),
            run_ai=False, send_telegram=send_telegram,
        )
        if t:
            chunks.append(t)
    return "\n\n---\n\n".join(chunks) if chunks else "關注量化快照無結果。"


def cmd_watchlist_reports(cfg: Config, *, send_telegram: bool = False) -> str:
    return cmd_watchlist_quant_summary(cfg, send_telegram=send_telegram)


def cmd_top_scan_list(cfg: Config, limit: int = 10) -> str:
    path = Path(cfg.analysis_output_dir) / "candidates.jsonl"
    if not path.is_file():
        return "尚無候選資料：請先執行 `python main.py --once`。"
    recs: list[dict] = []
    for line in path.read_text(encoding="utf-8").strip().splitlines():
        if not line.strip():
            continue
        try:
            recs.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    if not recs:
        return "候選池為空。"
    limit = max(1, min(limit, len(recs), 50))
    out: list[str] = [f"📊 今日候選池 Top {limit}", ""]
    for rec in recs[:limit]:
        rank = rec.get("rank", "?")
        code = rec.get("code", "?")
        name = rec.get("name", "")
        simple = rec.get("simple_score") if isinstance(rec.get("simple_score"), dict) else None
        if cfg.use_simple_mode and simple:
            out.append(
                f"#{rank} {code} {name}  總分{float(simple.get('total', 0)):.0f}/100  "
                f"{simple.get('type', '觀察')}  {simple.get('volume_label', '')}"
            )
            continue
        sb = float(rec.get("stage_b_rank_score", 0))
        tot = float(rec.get("total_0_100", 0))
        etf_sig = rec.get("etf_signal_type", "")
        sig_tag = f" 🆕{etf_sig}" if etf_sig else ""
        out.append(f"#{rank} {code} {name}  精篩{sb:.0f}  綜合{tot:.0f}{sig_tag}")
    return "\n".join(out)


def cmd_top_n_plans(cfg: Config, n: int) -> str:
    path = Path(cfg.analysis_output_dir) / "candidates.jsonl"
    if not path.is_file():
        return "尚無候選資料：請先執行 `python main.py --once`。"
    recs: list[dict] = []
    for line in path.read_text(encoding="utf-8").strip().splitlines():
        if not line.strip():
            continue
        try:
            recs.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    if not recs:
        return "候選池為空。"
    n = max(1, min(n, len(recs), 10))
    chunks: list[str] = []
    for rec in recs[:n]:
        code = str(rec.get("code", "")).strip()
        if not code:
            continue
        rr_raw = rec.get("rank")
        rr: Optional[int] = int(rr_raw) if isinstance(rr_raw, (int, float)) else None
        text = _run_ticker(
            cfg, code, frozenset({"watchlist"}),
            from_market_scan=True,
            recommend_rank=rr,
            run_ai=True, force_ai=True, send_telegram=False,
        )
        if text:
            chunks.append(text)
    return "\n\n---\n\n".join(chunks) if chunks else "無法產生交易計畫。"


def cmd_risk_summary(
    cfg: Config,
    *,
    portfolio: Optional[PortfolioSnapshot] = None,
) -> str:
    if portfolio is None:
        notion_pf_codes, pf_entries = read_portfolio(cfg)
    else:
        notion_pf_codes, pf_entries = portfolio
    codes = list(notion_pf_codes) if notion_pf_codes else list(cfg.portfolio)
    if not codes:
        return "風險：無持倉資料。"
    rows: list[tuple[float, str, str]] = []
    for c in codes:
        bundle = fetch_quote(cfg, c)
        if bundle is None:
            continue
        fd = None
        try:
            fd = fetch_fundamental(cfg, bundle.ticker)
        except Exception:
            pass
        q = analyze(cfg, bundle, fd)
        if q is None:
            continue
        entry = pf_entries.get(c)
        pnl = 0.0
        if entry and entry.avg_cost and entry.avg_cost > 0:
            pnl = (q.price - entry.avg_cost) / entry.avg_cost * 100
        risk = "高" if q.rsi >= 75 else ("低" if q.rsi <= 35 else "中")
        label = q.name_zh or q.name
        rows.append((pnl, risk, f"{label}（{c}） 損益約 {pnl:+.1f}% | RSI {q.rsi:.0f} | 風險{risk}"))
    rows.sort(key=lambda x: x[0])
    worst = [r[2] for r in rows[:5]]
    return "風險優先（損益偏低或技術偏弱）前幾名：\n" + "\n".join(f"• {w}" for w in worst)

"""
主流程：合併來源（Notion 持股 / .env 關注 / 市場掃描）→ 去重 → 逐檔分析 → JSON 紀錄與 Telegram。
"""
from __future__ import annotations

import logging
from typing import Dict, FrozenSet, Optional

from config import Config
from integration.notion_layer import PortfolioEntry, read_portfolio
from layer.ai_layer import generate_analysis
from layer.chip_layer import fetch_chip_data
from layer.data_layer import fetch_quote
from layer.fundamental_layer import fetch_fundamental
from layer.news_layer import fetch_news
from layer.persistence_layer import publish
from layer.processing_layer import analyze
from layer.scanner_layer import scan_market_candidates

from .analysis_types import AnalysisMode

logger = logging.getLogger(__name__)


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
) -> None:
    label = _label_for_modes(modes)

    bundle = fetch_quote(cfg, ticker)
    if bundle is None:
        logger.warning("%s 無法取得行情，略過：%s", label, ticker)
        return

    resolved = bundle.ticker  # 已含正確 .TW / .TWO 後綴

    fd = None
    try:
        fd = fetch_fundamental(cfg, resolved)
    except Exception:
        logger.warning("%s 基本面擷取失敗，降級純技術：%s", label, resolved)

    q = analyze(cfg, bundle, fd)
    if q is None:
        logger.warning("%s 資料不足，略過：%s", label, resolved)
        return

    logger.info(
        "%s [%s] 技術%.0f + 基本面%.0f = 總分%.0f | %s",
        label, q.ticker, q.score_tech, q.score_fund, q.score, q.status_text,
    )

    # ── 新聞 + 籌碼 ───────────────────────────────────────────────
    news = fetch_news(
        resolved,
        company_name=(q.name_zh or q.name),
    ) if cfg.news_enabled else []
    chip = fetch_chip_data(resolved) if cfg.chip_data_enabled else None

    # ── 持倉成本（來自 Notion 持股 DB）────────────────────────────
    avg_cost: Optional[float] = None
    shares: Optional[float] = None
    if entry is not None:
        avg_cost = entry.avg_cost
        shares = entry.shares

    # ── 是否呼叫 AI ───────────────────────────────────────────────
    is_holding = "portfolio" in modes
    run_ai = is_holding or q.pass_ai

    analysis = None
    if run_ai:
        if is_holding and not q.pass_ai:
            logger.info(
                "%s 分數僅 %.0f，因屬持倉強制啟動 AI：%s",
                label, q.score, q.ticker,
            )
        try:
            analysis = generate_analysis(
                cfg,
                q,
                modes=modes,
                from_market_scan=from_market_scan,
                news=news,
                chip=chip,
                portfolio_avg_cost=avg_cost,
                portfolio_shares=shares,
                fundamental=fd,
            )
        except Exception:
            logger.exception("%s AI 分析失敗：%s", label, q.ticker)
    else:
        logger.info(
            "%s 分數未達門檻 %.0f（得分 %.0f），略過 AI：%s",
            label, cfg.score_threshold, q.score, q.ticker,
        )

    publish(
        cfg,
        q,
        analysis,
        meta={
            "modes": sorted(modes),
            "from_market_scan": from_market_scan,
        },
    )


def run_pipeline(cfg: Config) -> None:
    # ── 三個來源 ──────────────────────────────────────────────────
    # 1. Notion 持股（優先）→ fallback .env PORTFOLIO
    notion_pf_codes, pf_entries = read_portfolio(cfg)
    pf_codes = notion_pf_codes if notion_pf_codes else cfg.portfolio

    # 2. 關注清單僅來自 .env WATCHLIST
    wl_codes = cfg.watchlist

    # 3. 市場掃描（自動）
    scan_hits = scan_market_candidates(cfg)

    pf_set = set(pf_codes)
    wl_set = set(wl_codes)
    scan_set = set(scan_hits)
    all_tickers = sorted(pf_set | wl_set | scan_set)

    logger.info(
        "=== 開始掃描：%d 檔（持倉 %d + 關注 %d + 市場掃描命中 %d）===",
        len(all_tickers), len(pf_set), len(wl_set), len(scan_set),
    )

    for ticker in all_tickers:
        modes: set[AnalysisMode] = set()
        if ticker in pf_set:
            modes.add("portfolio")
        if ticker in wl_set:
            modes.add("watchlist")
        if not modes:
            modes.add("watchlist")

        entry: Optional[PortfolioEntry] = pf_entries.get(ticker)
        _run_ticker(
            cfg,
            ticker,
            frozenset(modes),
            from_market_scan=(ticker in scan_set),
            entry=entry,
        )

    logger.info("=== 掃描結束 ===")

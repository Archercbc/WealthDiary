from __future__ import annotations

import logging
from typing import FrozenSet

from ai_layer import AnalysisMode, generate_analysis
from config import Config
from data_layer import fetch_quote
from fundamental_layer import fetch_fundamental
from persistence_layer import publish
from processing_layer import analyze

logger = logging.getLogger(__name__)


def _label_for_modes(modes: FrozenSet[AnalysisMode]) -> str:
    if modes == frozenset({"watchlist", "portfolio"}):
        return "【關注+持倉】"
    if "portfolio" in modes:
        return "【持倉】"
    return "【關注】"


def _run_ticker(cfg: Config, ticker: str, modes: FrozenSet[AnalysisMode]) -> None:
    label = _label_for_modes(modes)

    bundle = fetch_quote(cfg, ticker)
    if bundle is None:
        logger.warning("%s 無法取得行情，略過：%s", label, ticker)
        return

    resolved = bundle.ticker

    fd = None
    try:
        fd = fetch_fundamental(cfg, resolved)
    except Exception:
        logger.warning("%s 基本面擷取失敗，降級為純技術分析：%s", label, ticker)

    q = analyze(cfg, bundle, fd)
    if q is None:
        logger.warning("%s 資料不足，略過：%s", label, ticker)
        return

    logger.info(
        "%s [%s] 技術%.0f + 基本面%.0f = 總分%.0f | %s",
        label, q.ticker, q.score_tech, q.score_fund, q.score, q.status_text,
    )

    is_holding = "portfolio" in modes
    run_ai = is_holding or q.pass_ai

    analysis = None
    if run_ai:
        if is_holding and not q.pass_ai:
            logger.info(
                "%s 分數僅 %.0f，因屬持倉強制啟動 AI：%s",
                label,
                q.score,
                q.ticker,
            )
        try:
            analysis = generate_analysis(cfg, q, modes=modes)
        except Exception:
            logger.exception("%s AI 分析失敗：%s", label, q.ticker)
    else:
        logger.info(
            "%s 分數未達門檻 %.0f（得分 %.0f），略過 AI：%s",
            label,
            cfg.score_threshold,
            q.score,
            q.ticker,
        )

    publish(cfg, q, analysis, meta={"modes": sorted(modes)})


def run_pipeline(cfg: Config) -> None:
    watchlist = cfg.watchlist
    portfolio = cfg.portfolio
    wl_set = set(watchlist)
    pf_set = set(portfolio)
    all_tickers = sorted(wl_set | pf_set)
    overlap = len(wl_set & pf_set)

    logger.info(
        "=== 開始掃描：%d 檔不重複標的（關注 %d + 持倉 %d，重疊 %d）===",
        len(all_tickers),
        len(watchlist),
        len(portfolio),
        overlap,
    )

    for ticker in all_tickers:
        modes: set[AnalysisMode] = set()
        if ticker in wl_set:
            modes.add("watchlist")
        if ticker in pf_set:
            modes.add("portfolio")
        _run_ticker(cfg, ticker, frozenset(modes))

    logger.info("=== 掃描結束 ===")

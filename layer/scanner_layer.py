"""
市場掃描層：
  1. 從 TWSE / TPEx 公司清單依「產業關鍵字」自動篩出目標股池（可再加 MARKET_SCAN 手動代號）
  2. 每檔先通過「三關卡」後才進入技術評分，降低無效運算並減少對資料源的突發流量

三關卡（全部成立才繼續）：
  - MA5 > MA20 > MA60（多頭排列）
  - 收盤 > MA20（在月線之上）
  - 當日成交量 / 20 日均量 ≥ GATE_VOL_RATIO（預設放量門檻）

通過後再檢查次要技術條件（5 取至少 SECONDARY_MIN_HITS）：
  20 日量比、收盤>月線、RSI、KD 金叉、MA5>MA20 等（與舊版同源）

母體為空時：多為未設定 SECTOR_KEYWORDS 且 MARKET_SCAN 為空。
命中 0 檔時：可能關卡過嚴或當日無標的同時滿足條件。
"""
from __future__ import annotations

import json
import logging
import time
import urllib.request
from typing import Dict, List, Tuple

import pandas as pd

from config import Config
from .data_layer import fetch_quote
from .processing_layer import build_indicator_frame

logger = logging.getLogger(__name__)

_TWSE_CO_LIST = "https://openapi.twse.com.tw/v1/opendata/t187ap04_L"
_TPEX_CO_LIST = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_companies"

# 關卡：成交量須達 20 日均量的倍率（可略調高以降低雜訊）
_GATE_VOL_RATIO = 1.15
# 通過三關卡後，五條次要條件至少命中幾條
_SECONDARY_MIN_HITS = 3
# 每檔之間暫停（秒），降低對 yfinance / 行情來源的連續請求頻率
_REQUEST_PAUSE_SEC = 0.15


def _fetch_json(url: str) -> list:
    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (compatible; StockMonitor/1.0)",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        logger.warning("清單擷取失敗（%s）：%s", url, e)
        return []


def _sector_pool_from_twse(keywords: Tuple[str, ...]) -> List[str]:
    companies = _fetch_json(_TWSE_CO_LIST)
    codes: List[str] = []
    for co in companies:
        industry = str(co.get("產業別") or co.get("industry") or "")
        code = str(co.get("公司代號") or co.get("stockCode") or "").strip()
        if not code or not code.isdigit():
            continue
        if any(kw in industry for kw in keywords):
            codes.append(code)
    logger.info(
        "TWSE 產業篩選（%s）：找到 %d 檔",
        ",".join(keywords),
        len(codes),
    )
    return codes


def _sector_pool_from_tpex(keywords: Tuple[str, ...]) -> List[str]:
    companies = _fetch_json(_TPEX_CO_LIST)
    codes: List[str] = []
    for co in companies:
        industry = str(
            co.get("產業別")
            or co.get("industryCategory")
            or co.get("industry")
            or ""
        )
        code = str(co.get("SecuritiesCompanyCode") or co.get("stockCode") or "").strip()
        if not code or not code.isdigit():
            continue
        if any(kw in industry for kw in keywords):
            codes.append(code)
    logger.info(
        "TPEx 產業篩選（%s）：找到 %d 檔",
        ",".join(keywords),
        len(codes),
    )
    return codes


def build_sector_pool(cfg: Config) -> List[str]:
    manual = list(cfg.market_scan_pool)
    if not cfg.sector_keywords:
        if not manual:
            logger.warning(
                "市場掃描母體為空：請在 .env 設定 SECTOR_KEYWORDS（產業關鍵字）"
                " 或 MARKET_SCAN（手動代號），否則掃描命中永遠為 0。"
            )
        else:
            logger.info("未設定 SECTOR_KEYWORDS，僅使用 MARKET_SCAN 共 %d 檔", len(manual))
        return manual

    twse = _sector_pool_from_twse(cfg.sector_keywords)
    tpex = _sector_pool_from_tpex(cfg.sector_keywords)
    combined = list(dict.fromkeys(twse + tpex + manual))
    logger.info("掃描母體合計（含 MARKET_SCAN）：%d 檔", len(combined))
    return combined


def _hard_gate(lat: pd.Series) -> bool:
    ma5 = float(lat.get("MA5", 0) or 0)
    ma20 = float(lat.get("MA20", 0) or 0)
    ma60 = float(lat.get("MA60", 0) or 0)
    close = float(lat.get("Close", 0) or 0)
    vol20 = float(lat.get("VOL_MA20", 0) or 0)
    v = float(lat.get("Volume", 0) or 0)
    if ma5 <= ma20 or ma20 <= ma60:
        return False
    if close <= ma20:
        return False
    if vol20 <= 0 or (v / vol20) < _GATE_VOL_RATIO:
        return False
    return True


def _scan_score(lat: pd.Series, prv: pd.Series) -> Tuple[int, List[str]]:
    hits: List[str] = []

    vol20 = float(lat.get("VOL_MA20", 0) or 0)
    v = float(lat.get("Volume", 0) or 0)
    if vol20 > 0 and v / vol20 > 1.5:
        hits.append("20日量比>1.5")

    if float(lat.get("Close", 0) or 0) > float(lat.get("MA20", 0) or 0):
        hits.append("收盤>月線")

    if float(lat.get("RSI", 0) or 0) > 50.0:
        hits.append("RSI>50")

    k0 = float(prv.get("K", 50) or 50)
    d0 = float(prv.get("D", 50) or 50)
    k1 = float(lat.get("K", 50) or 50)
    d1 = float(lat.get("D", 50) or 50)
    if k0 <= d0 and k1 > d1:
        hits.append("KD黃金交叉")

    if float(lat.get("MA5", 0) or 0) > float(lat.get("MA20", 0) or 0):
        hits.append("MA5>MA20")

    return len(hits), hits


def scan_market_candidates(cfg: Config) -> List[str]:
    """
    先通過三關卡，再要求次要條件至少 SECONDARY_MIN_HITS / 5，
    依加權分排序取前 scan_top_n。
    """
    pool = build_sector_pool(cfg)
    if not pool:
        return []

    ranked: List[Tuple[str, int]] = []
    for i, code in enumerate(pool):
        if i > 0:
            time.sleep(_REQUEST_PAUSE_SEC)
        bundle = fetch_quote(cfg, code)
        if bundle is None:
            continue
        df = build_indicator_frame(bundle)
        if df is None:
            continue
        lat = df.iloc[-1]
        prv = df.iloc[-2]
        if not _hard_gate(lat):
            continue
        n_hit, _ = _scan_score(lat, prv)
        if n_hit < _SECONDARY_MIN_HITS:
            continue
        bonus = float(lat.get("RSI", 0) or 0) / 100 + float(lat.get("VOL_MA5", 1) or 1)
        ranked.append((bundle.ticker.split(".")[0], n_hit * 100 + bonus))

    ranked.sort(key=lambda x: -x[1])
    top = [c for c, _ in ranked[: cfg.scan_top_n]]
    logger.info(
        "市場掃描：母體 %d 檔，通過三關卡且次要≥%d 條，取前 %d：%s",
        len(pool),
        _SECONDARY_MIN_HITS,
        cfg.scan_top_n,
        ",".join(top) if top else "（無）",
    )
    return top

"""
基本面擷取層：yfinance info + TWSE OpenAPI（免費，無需金鑰）。
FinMind 作為可選備援，有 token 才啟用。
"""
from __future__ import annotations

import logging
import urllib.request
import json
from dataclasses import dataclass
from typing import Optional

import yfinance as yf

from config import Config

logger = logging.getLogger(__name__)


def is_tw_etf(ticker: str) -> bool:
    """台股 ETF 多為代號 00 開頭（例：0050.TW、00713.TW）。"""
    code = ticker.split(".")[0].strip()
    return len(code) >= 4 and code.startswith("00")


@dataclass(frozen=True)
class FundamentalData:
    ticker: str
    # 估值
    pe_trailing: Optional[float]      # 本益比（TTM）
    pe_forward: Optional[float]       # 預估本益比
    pb_ratio: Optional[float]         # 股價淨值比
    # 獲利能力
    eps_trailing: Optional[float]     # EPS（過去12個月）
    eps_forward: Optional[float]      # EPS（預估）
    eps_growth_yoy: Optional[float]   # 獲利年增率（0.2 = 20%）
    revenue_growth_yoy: Optional[float]  # 營收年增率
    roe: Optional[float]              # 股東權益報酬率
    gross_margin: Optional[float]     # 毛利率
    operating_margin: Optional[float] # 營業利益率
    # 股息
    dividend_yield: Optional[float]   # 殖利率（0.03 = 3%）
    # 財務健康
    debt_to_equity: Optional[float]   # 負債比
    current_ratio: Optional[float]    # 流動比率
    # 分析師
    analyst_target: Optional[float]   # 分析師平均目標價
    analyst_rating: Optional[str]     # buy / hold / sell
    # 來源標記
    pe_source: str                    # "twse" 或 "yahoo"


def _safe_float(val, default=None) -> Optional[float]:
    """安全轉換，None / NaN / 空字串都回傳 default。"""
    if val is None:
        return default
    try:
        f = float(val)
        return default if (f != f) else f  # NaN check
    except (ValueError, TypeError):
        return default


def _fetch_twse_pe(ticker: str) -> Optional[float]:
    """
    從 TWSE OpenAPI 取得本益比，免費無金鑰限制。
    ticker 格式：2330.TW → 只取 2330 部分。
    """
    code = ticker.split(".")[0]
    url = "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL"
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        for row in data:
            if row.get("Code") == code:
                return _safe_float(row.get("PEratio"))
    except Exception as e:
        logger.warning("TWSE API 失敗（%s）：%s", ticker, e)
    return None


def _fetch_twse_full(ticker: str) -> dict:
    """回傳 TWSE 整列資料 {PEratio, DividendYield, PBratio}。"""
    code = ticker.split(".")[0]
    url = "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL"
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        for row in data:
            if row.get("Code") == code:
                return row
    except Exception as e:
        logger.warning("TWSE API 失敗（%s）：%s", ticker, e)
    return {}


def fetch_fundamental(cfg: Config, ticker: str) -> Optional[FundamentalData]:
    """
    主要入口：先抓 yfinance info，再用 TWSE API 補正本益比。
    ETF 不適用 PE/EPS/ROE 等個股指標，僅擷取殖利率等，避免誤判。
    """
    if is_tw_etf(ticker):
        info: dict = {}
        try:
            info = yf.Ticker(ticker).info or {}
        except Exception as e:
            logger.warning("yfinance info 失敗（%s）：%s", ticker, e)
        twse = _fetch_twse_full(ticker)
        twse_yield = _safe_float(twse.get("DividendYield"))
        div_yield_raw = _safe_float(info.get("dividendYield"))
        div_yield = (twse_yield / 100) if twse_yield else div_yield_raw
        return FundamentalData(
            ticker=ticker,
            pe_trailing=None,
            pe_forward=None,
            pb_ratio=None,
            eps_trailing=None,
            eps_forward=None,
            eps_growth_yoy=None,
            revenue_growth_yoy=None,
            roe=None,
            gross_margin=None,
            operating_margin=None,
            dividend_yield=div_yield,
            debt_to_equity=None,
            current_ratio=None,
            analyst_target=None,
            analyst_rating=None,
            pe_source="etf",
        )

    try:
        info = yf.Ticker(ticker).info
    except Exception as e:
        logger.warning("yfinance info 失敗（%s）：%s", ticker, e)
        info = {}

    twse = _fetch_twse_full(ticker)
    twse_pe = _safe_float(twse.get("PEratio"))
    twse_pb = _safe_float(twse.get("PBratio"))
    twse_yield = _safe_float(twse.get("DividendYield"))

    pe_trailing = twse_pe if twse_pe else _safe_float(info.get("trailingPE"))
    pe_source = "twse" if twse_pe else "yahoo"

    div_yield_raw = _safe_float(info.get("dividendYield"))
    div_yield = (twse_yield / 100) if twse_yield else div_yield_raw

    return FundamentalData(
        ticker=ticker,
        pe_trailing=pe_trailing,
        pe_forward=_safe_float(info.get("forwardPE")),
        pb_ratio=twse_pb if twse_pb else _safe_float(info.get("priceToBook")),
        eps_trailing=_safe_float(info.get("trailingEps")),
        eps_forward=_safe_float(info.get("forwardEps")),
        eps_growth_yoy=_safe_float(info.get("earningsGrowth")),
        revenue_growth_yoy=_safe_float(info.get("revenueGrowth")),
        roe=_safe_float(info.get("returnOnEquity")),
        gross_margin=_safe_float(info.get("grossMargins")),
        operating_margin=_safe_float(info.get("operatingMargins")),
        dividend_yield=div_yield,
        debt_to_equity=_safe_float(info.get("debtToEquity")),
        current_ratio=_safe_float(info.get("currentRatio")),
        analyst_target=_safe_float(info.get("targetMeanPrice")),
        analyst_rating=info.get("recommendationKey") or None,
        pe_source=pe_source,
    )   
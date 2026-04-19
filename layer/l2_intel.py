"""L2 籌碼／基本面／新聞／大盤情境。"""
from __future__ import annotations

# ─── chip_layer.py ───


import json
import logging
import urllib.request
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Dict, Optional

logger = logging.getLogger(__name__)

_T86_URL = (
    "https://www.twse.com.tw/rwd/zh/fund/T86"
    "?date={date}&selectType=ALLBUT0999&response=json"
)

# 當日資料快取（避免同一批股票重複打 API）
_cache: Dict[str, dict] = {}


@dataclass(frozen=True)
class ChipData:
    ticker: str
    trade_date: str
    foreign_net: Optional[float]      # 外資買賣超（張，正=買超）
    trust_net: Optional[float]        # 投信買賣超
    dealer_net: Optional[float]       # 自營商買賣超（含避險）
    total_inst_net: Optional[float]   # 三大法人合計


def _safe_int(s: str) -> Optional[float]:
    try:
        return float(s.replace(",", "").replace("+", "").strip())
    except (ValueError, AttributeError):
        return None


def _fetch_t86(trade_date: str) -> dict:
    if trade_date in _cache:
        return _cache[trade_date]
    url = _T86_URL.format(date=trade_date)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        _cache[trade_date] = data
        return data
    except Exception as e:
        logger.warning("TWSE T86 擷取失敗（%s）：%s", trade_date, e)
        return {}


def _parse_anchor_date(trade_date: Optional[str]) -> date:
    if not trade_date:
        return date.today()
    s = str(trade_date).strip()
    if len(s) >= 8 and s[:8].isdigit():
        return date(int(s[:4]), int(s[4:6]), int(s[6:8]))
    if len(s) >= 10 and s[4] == "-":
        return date.fromisoformat(s[:10])
    return date.today()


def _find_row(rows: list, code: str) -> Optional[list]:
    for row in rows:
        if isinstance(row, list) and len(row) > 1 and str(row[0]).strip() == code:
            return row
    return None


def fetch_chip_data(
    ticker: str,
    trade_date: Optional[str] = None,
) -> Optional[ChipData]:
    """
    ticker 格式：'2330.TW' 或純數字 '2330'。
    trade_date：yyyymmdd，None 代表今日（自動往前找至多 5 個交易日）。
    """
    code = ticker.split(".")[0]

    # 嘗試日期序列（今日往前，僅週一至週五列入候選）
    base = _parse_anchor_date(trade_date) if trade_date else date.today()
    candidates = []
    d = base
    while len(candidates) < 5:
        if d.weekday() < 5:  # Mon-Fri
            candidates.append(d.strftime("%Y%m%d"))
        d -= timedelta(days=1)

    for dt in candidates:
        raw = _fetch_t86(dt)
        rows = raw.get("data", [])
        if not rows:
            continue
        row = _find_row(rows, code)
        if row is None:
            continue

        # T86 欄位順序（以 TWSE 公告為準）：
        # [0]代號 [1]名稱
        # [2]外資買進 [3]外資賣出 [4]外資買賣超
        # [5]外資自營買進 [6]外資自營賣出 [7]外資自營買賣超
        # [8]投信買進 [9]投信賣出 [10]投信買賣超
        # [11]自營商(自行)買賣超 [12]自營商(避險)買賣超
        # [13]三大法人買賣超
        try:
            foreign_net = _safe_int(row[4]) if len(row) > 4 else None
            trust_net = _safe_int(row[10]) if len(row) > 10 else None
            # 自營商合計（含避險）
            d_self = _safe_int(row[11]) if len(row) > 11 else None
            d_hedge = _safe_int(row[12]) if len(row) > 12 else None
            dealer_net = (
                (d_self or 0) + (d_hedge or 0)
                if d_self is not None or d_hedge is not None
                else None
            )
            total_net = _safe_int(row[13]) if len(row) > 13 else None
        except (IndexError, TypeError):
            continue

        return ChipData(
            ticker=ticker,
            trade_date=dt,
            foreign_net=foreign_net,
            trust_net=trust_net,
            dealer_net=dealer_net,
            total_inst_net=total_net,
        )

    logger.debug("無籌碼資料（可能上櫃/停市）：%s", code)
    return None


def format_chip_for_prompt(chip: Optional[ChipData]) -> str:
    if chip is None:
        return "籌碼資料不可用（可能為上櫃股、假日或資料延遲）。"
    f_str = f"{chip.foreign_net:+,.0f} 張" if chip.foreign_net is not None else "資訊不足"
    t_str = f"{chip.trust_net:+,.0f} 張" if chip.trust_net is not None else "資訊不足"
    d_str = f"{chip.dealer_net:+,.0f} 張" if chip.dealer_net is not None else "資訊不足"
    tot_str = f"{chip.total_inst_net:+,.0f} 張" if chip.total_inst_net is not None else "資訊不足"
    return (
        f"外資：{f_str}　投信：{t_str}　自營商：{d_str}　三大法人合計：{tot_str}"
        f"　（{chip.trade_date[:4]}/{chip.trade_date[4:6]}/{chip.trade_date[6:]}）"
    )


# ─── fundamental_layer.py ───


import dataclasses
import logging
import urllib.request
import json
from dataclasses import dataclass
from typing import Dict, Optional

import yfinance as yf

from config import Config
from layer.l1_data import save_fundamental_dict, try_load_fundamental_dict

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


def fetch_bwibbu_all_index() -> Dict[str, dict]:
    """
    單次請求 TWSE OpenAPI BWIBBU_ALL（免費、無金鑰），回傳 Code → 列。
    每日收盤後更新；掃描 Stage B 只應呼叫一次再查表，避免每檔重複下載全市場 JSON。
    """
    url = "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL"
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        out: Dict[str, dict] = {}
        for row in data:
            c = row.get("Code")
            if c:
                out[str(c)] = row
        logger.info("TWSE BWIBBU_ALL 已載入 %d 筆（單次請求）", len(out))
        return out
    except Exception as e:
        logger.warning("TWSE BWIBBU_ALL 批次載入失敗：%s", e)
        return {}


def fetch_fundamental(
    cfg: Config,
    ticker: str,
    *,
    twse_row: Optional[dict] = None,
) -> Optional[FundamentalData]:
    """
    主要入口：yfinance info + TWSE 本益比／淨值比（OpenAPI 優先於 Yahoo）。
    twse_row：若已由 fetch_bwibbu_all_index 帶入該檔列，可避免重複 HTTP。
    ETF 不適用 PE/EPS/ROE 等個股指標，僅擷取殖利率等，避免誤判。
    """
    cached = try_load_fundamental_dict(cfg, ticker)
    if cached is not None:
        try:
            return FundamentalData(**cached)
        except Exception:
            logger.debug("基本面快取結構不符，重新擷取：%s", ticker)

    if is_tw_etf(ticker):
        info: dict = {}
        try:
            info = yf.Ticker(ticker).info or {}
        except Exception as e:
            logger.warning("yfinance info 失敗（%s）：%s", ticker, e)
        if twse_row is not None and twse_row:
            twse = dict(twse_row)
        else:
            twse = _fetch_twse_full(ticker)
        twse_yield = _safe_float(twse.get("DividendYield"))
        div_yield_raw = _safe_float(info.get("dividendYield"))
        div_yield = (twse_yield / 100) if twse_yield else div_yield_raw
        fd = FundamentalData(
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
        save_fundamental_dict(cfg, ticker, dataclasses.asdict(fd))
        return fd

    try:
        info = yf.Ticker(ticker).info
    except Exception as e:
        logger.warning("yfinance info 失敗（%s）：%s", ticker, e)
        info = {}

    if twse_row is not None and twse_row:
        twse = dict(twse_row)
    else:
        twse = _fetch_twse_full(ticker)
    twse_pe = _safe_float(twse.get("PEratio"))
    twse_pb = _safe_float(twse.get("PBratio"))
    twse_yield = _safe_float(twse.get("DividendYield"))

    pe_trailing = twse_pe if twse_pe else _safe_float(info.get("trailingPE"))
    pe_source = "twse" if twse_pe else "yahoo"

    div_yield_raw = _safe_float(info.get("dividendYield"))
    div_yield = (twse_yield / 100) if twse_yield else div_yield_raw

    fd = FundamentalData(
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
    save_fundamental_dict(cfg, ticker, dataclasses.asdict(fd))
    return fd

# ─── news_layer.py ───


import logging
import urllib.parse
import urllib.request
import json
from dataclasses import dataclass
from typing import TYPE_CHECKING, List, Optional

import yfinance as yf

from layer.l1_data import save_news_items, try_load_news_items

if TYPE_CHECKING:
    from config import Config

logger = logging.getLogger(__name__)

_GNEWS_RSS = "https://news.google.com/rss/search?q={query}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant"
_MOPS_URL = (
    "https://mops.twse.com.tw/mops/web/ajax_t05st01"
    "?encodeURIComponent=1&step=1&firstin=1&off=1&keyword4=&code1="
    "&TYPEK=all&co_id={code}&begin_date=&end_date=&real_word=yes&s_date=&e_date="
)


@dataclass(frozen=True)
class NewsItem:
    title: str
    publisher: str
    link: str
    source: str  # "yfinance" | "gnews" | "mops"


def _yf_news(ticker: str, max_items: int) -> List[NewsItem]:
    try:
        tk = yf.Ticker(ticker)
        raw = tk.news or []
        items: List[NewsItem] = []
        for n in raw[:max_items]:
            # yfinance 新舊版格式容錯
            content = n.get("content", {})
            title = (
                content.get("title")
                or n.get("title")
                or ""
            )
            publisher = (
                content.get("provider", {}).get("displayName")
                or n.get("publisher")
                or ""
            )
            link = (
                content.get("canonicalUrl", {}).get("url")
                or n.get("link")
                or ""
            )
            if title:
                items.append(NewsItem(title=title, publisher=publisher, link=link, source="yfinance"))
        return items
    except Exception as e:
        logger.debug("yfinance 新聞擷取失敗（%s）：%s", ticker, e)
        return []


def _gnews_rss(query: str, max_items: int) -> List[NewsItem]:
    """Google News RSS，無需任何 API Key。"""
    try:
        url = _GNEWS_RSS.format(query=urllib.parse.quote(query))
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            xml = resp.read().decode("utf-8", errors="replace")
    except Exception as e:
        logger.debug("Google News RSS 擷取失敗：%s", e)
        return []

    import re
    items: List[NewsItem] = []
    for m in re.finditer(r"<item>(.*?)</item>", xml, re.DOTALL):
        chunk = m.group(1)
        title_m = re.search(r"<title>(.*?)</title>", chunk, re.DOTALL)
        link_m = re.search(r"<link>(.*?)</link>", chunk, re.DOTALL)
        src_m = re.search(r"<source[^>]*>(.*?)</source>", chunk)
        title = (title_m.group(1).strip() if title_m else "").replace("<![CDATA[", "").replace("]]>", "").strip()
        if title:
            items.append(
                NewsItem(
                    title=title,
                    publisher=src_m.group(1).strip() if src_m else "",
                    link=link_m.group(1).strip() if link_m else "",
                    source="gnews",
                )
            )
        if len(items) >= max_items:
            break
    return items


def fetch_news(
    ticker: str,
    *,
    company_name: Optional[str] = None,
    max_items: int = 5,
    cfg: Optional["Config"] = None,
) -> List[NewsItem]:
    """
    擷取指定股票近期新聞。
    ticker 例：'2330.TW'
    company_name 用於 Google News 補充搜尋（中文名更精確）。
    cfg 若提供且啟用 sqlite_aux_cache，會先讀同日／TTL 內快取。
    """
    if cfg is not None:
        raw = try_load_news_items(cfg, ticker, max_items)
        if raw:
            out: List[NewsItem] = []
            for row in raw:
                try:
                    out.append(
                        NewsItem(
                            title=str(row.get("title", "")),
                            publisher=str(row.get("publisher", "")),
                            link=str(row.get("link", "")),
                            source=str(row.get("source", "")),
                        )
                    )
                except Exception:
                    continue
            if out:
                return out[:max_items]

    code = ticker.split(".")[0]
    items = _yf_news(ticker, max_items)

    if len(items) < 3:
        query = company_name or code
        items += _gnews_rss(query, max_items - len(items))

    result = items[:max_items]
    if cfg is not None:
        payload = [
            {
                "title": n.title,
                "publisher": n.publisher,
                "link": n.link,
                "source": n.source,
            }
            for n in result
        ]
        save_news_items(cfg, ticker, max_items, payload)
    return result


def format_news_for_prompt(news: List[NewsItem]) -> str:
    if not news:
        return "近期無相關新聞。"
    lines = []
    for n in news:
        src = f"（{n.publisher}）" if n.publisher else ""
        lines.append(f"• {n.title}{src}")
    return "\n".join(lines)


# ─── market_context_layer.py ───


import logging
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

_CTX_CACHE: Dict[str, Any] | None = None


def _mini_trend(sym: str) -> Dict[str, Any]:
    try:
        import yfinance as yf

        h = yf.Ticker(sym).history(period="6d")
        if h is None or h.empty or len(h) < 2:
            return {"available": False, "symbol": sym}
        last = float(h["Close"].iloc[-1])
        prev = float(h["Close"].iloc[-2])
        chg = round((last - prev) / prev * 100, 2) if prev else None
        return {
            "available": True,
            "symbol": sym,
            "last_close": round(last, 2),
            "daily_change_pct": chg,
        }
    except Exception as e:
        logger.debug("%s 擷取失敗：%s", sym, e)
        return {"available": False, "symbol": sym, "reason": str(e)}


def fetch_market_context() -> Dict[str, Any]:
    """每日行程內快取一次。"""
    global _CTX_CACHE
    if _CTX_CACHE is not None:
        return _CTX_CACHE

    try:
        import yfinance as yf

        t = yf.Ticker("0050.TW")
        h = t.history(period="10d")
        if h is None or h.empty or len(h) < 2:
            base: Dict[str, Any] = {"available": False, "reason": "no_tw_history"}
        else:
            last = float(h["Close"].iloc[-1])
            prev = float(h["Close"].iloc[-2])
            chg_pct = round((last - prev) / prev * 100, 2) if prev else None
            ma20 = float(h["Close"].rolling(20).mean().iloc[-1]) if len(h) >= 20 else None
            above_ma20 = last > ma20 if ma20 else None
            base = {
                "available": True,
                "taiwan_broad": {
                    "proxy_symbol": "0050.TW",
                    "last_close": round(last, 2),
                    "prior_close": round(prev, 2),
                    "daily_change_pct": chg_pct,
                    "vs_ma20": {
                        "ma20": round(ma20, 2) if ma20 else None,
                        "close_above_ma20": above_ma20,
                    },
                },
            }

        base["us_semiconductor_etf"] = _mini_trend("SOXX")
        base["nasdaq_composite"] = _mini_trend("^IXIC")
        base["note"] = (
            "0050=台股大盤代理；SOXX=美國半導體 ETF；^IXIC=那斯達克綜合。"
            "僅供相對強弱推理，非投資建議。"
        )
        _CTX_CACHE = base
        return _CTX_CACHE
    except Exception as e:
        logger.debug("market_context 擷取失敗：%s", e)
        _CTX_CACHE = {"available": False, "reason": str(e)}
        return _CTX_CACHE


def reset_market_context_cache() -> None:
    global _CTX_CACHE
    _CTX_CACHE = None

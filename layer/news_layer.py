"""
新聞層：擷取近期相關新聞標題，供 AI 判斷時作為外部訊息參考。

來源優先順序：
  1. yfinance Ticker.news（免費，無金鑰，自動對應台股）
  2. Google News RSS（免費，無金鑰，以英文代號查詢）
  3. 公開資訊觀測站重大訊息（TWSE MoPS，免費 API）
"""
from __future__ import annotations

import logging
import urllib.parse
import urllib.request
import json
from dataclasses import dataclass
from typing import List, Optional

import yfinance as yf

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
) -> List[NewsItem]:
    """
    擷取指定股票近期新聞。
    ticker 例：'2330.TW'
    company_name 用於 Google News 補充搜尋（中文名更精確）。
    """
    code = ticker.split(".")[0]
    items = _yf_news(ticker, max_items)

    if len(items) < 3:
        query = company_name or code
        items += _gnews_rss(query, max_items - len(items))

    return items[:max_items]


def format_news_for_prompt(news: List[NewsItem]) -> str:
    if not news:
        return "近期無相關新聞。"
    lines = []
    for n in news:
        src = f"（{n.publisher}）" if n.publisher else ""
        lines.append(f"• {n.title}{src}")
    return "\n".join(lines)

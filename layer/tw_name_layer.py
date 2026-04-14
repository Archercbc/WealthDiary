"""
台股代號 ↔ 中文簡稱：讀取專案根目錄 tw_stock_names.json（可選擇從 TWSE/TPEx API 重建）。
"""
from __future__ import annotations

import json
import logging
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

logger = logging.getLogger(__name__)

_JSON_PATH = Path(__file__).resolve().parent.parent / "tw_stock_names.json"

_TWSE_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L"
_TPEX_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"

_CACHE: Optional[Dict[str, Any]] = None


def _load_json() -> Dict[str, Any]:
    global _CACHE
    if _CACHE is not None:
        return _CACHE
    if _JSON_PATH.is_file():
        try:
            _CACHE = json.loads(_JSON_PATH.read_text(encoding="utf-8"))
        except Exception as e:
            logger.warning("讀取 %s 失敗：%s", _JSON_PATH, e)
            _CACHE = {}
    else:
        logger.warning("找不到 %s，中文名將回退為 yfinance 英文名", _JSON_PATH)
        _CACHE = {}
    return _CACHE


def get_entry(code: str) -> Optional[Dict[str, Any]]:
    """code：純數字代號，例如 '2330'。"""
    if not code:
        return None
    data = _load_json()
    return data.get(code.strip())


def resolve_names_for_ticker(ticker: str, yf_name: str) -> Tuple[str, str, str]:
    """
    回傳 (name_zh, name_en, display_name)。
    display_name 優先中文；無對照時用 yfinance 英文名。
    """
    code = ticker.split(".")[0].strip()
    en = (yf_name or "").strip()
    row = get_entry(code)
    zh = (row.get("name") or "").strip() if row else ""
    display = zh if zh else en
    return zh, en, display


def refresh_cache_from_api() -> int:
    """
    從 TWSE / TPEx 公開 API 重建 tw_stock_names.json。
    回傳寫入筆數。
    """

    def _fetch(url: str) -> list:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (compatible; StockMonitor/1.0)", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))

    out: Dict[str, Any] = {}
    try:
        for row in _fetch(_TWSE_URL):
            code = str(row.get("公司代號", "")).strip()
            name = str(row.get("公司簡稱", "")).strip()
            industry = str(row.get("產業別", "")).strip()
            if code.isdigit() and name:
                out[code] = {"name": name, "market": "TWSE", "industry": industry}
    except Exception as e:
        logger.warning("TWSE 公司清單失敗：%s", e)

    try:
        for row in _fetch(_TPEX_URL):
            code = str(row.get("SecuritiesCompanyCode", "")).strip()
            name = str(row.get("CompanyName", "")).strip()
            industry = str(row.get("Industry", "")).strip()
            if code.isdigit() and name:
                out[code] = {"name": name, "market": "TPEX", "industry": industry}
    except Exception as e:
        logger.warning("TPEx 公司清單失敗：%s", e)

    _JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    _JSON_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    global _CACHE
    _CACHE = out
    logger.info("已更新 %s，共 %d 筆", _JSON_PATH, len(out))
    return len(out)

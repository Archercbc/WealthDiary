from __future__ import annotations

import json
import requests
from pathlib import Path


TWSE_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L"
TPEX_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"


def fetch_json(url: str):
    r = requests.get(url, timeout=20)
    r.raise_for_status()
    return r.json()


def normalize_code(code: str) -> str:
    if not code:
        return ""
    return code.strip()


def build_map():
    twse = fetch_json(TWSE_URL)
    tpex = fetch_json(TPEX_URL)

    out = {}

    # TWSE
    for row in twse:
        code = normalize_code(row.get("公司代號", ""))
        name = row.get("公司簡稱", "").strip()
        industry = row.get("產業別", "").strip()

        if code and name:
            out[code] = {
                "name": name,
                "market": "TWSE",
                "industry": industry,
            }

    # TPEx
    for row in tpex:
        code = normalize_code(row.get("SecuritiesCompanyCode", ""))
        name = row.get("CompanyName", "").strip()
        industry = row.get("Industry", "").strip()

        if code and name:
            out[code] = {
                "name": name,
                "market": "TPEX",
                "industry": industry,
            }

    return out


def main():
    out = build_map()

    save_path = Path("data") / "tw_stock_names.json"
    save_path.parent.mkdir(parents=True, exist_ok=True)
    save_path.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"✅ 已輸出 {save_path}，共 {len(out)} 檔股票")


if __name__ == "__main__":
    main()
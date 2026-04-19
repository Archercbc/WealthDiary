"""
由 data/tw_stock_names.json 產生 data/tw_stock_map.json（純 code → 中文簡稱）。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
_SRC = _ROOT / "data" / "tw_stock_names.json"
_DST = _ROOT / "data" / "tw_stock_map.json"


def main() -> int:
    if not _SRC.is_file():
        print(f"找不到來源：{_SRC}", file=sys.stderr)
        return 1
    raw = json.loads(_SRC.read_text(encoding="utf-8"))
    out: dict[str, str] = {}
    for code, row in raw.items():
        if not isinstance(row, dict):
            continue
        name = (row.get("name") or "").strip()
        if name:
            out[str(code).strip()] = name
    _DST.parent.mkdir(parents=True, exist_ok=True)
    _DST.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"已寫入 {_DST}，共 {len(out)} 筆")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

from __future__ import annotations

import argparse
import os
import sys
from dataclasses import replace
from pathlib import Path
from typing import Iterable


ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def _bootstrap_legacy_venv() -> None:
    """Allow Codex/runtime Python to reuse pure-Python packages from a broken venv."""
    site = ROOT / "venv" / "Lib" / "site-packages"
    if site.is_dir() and str(site) not in sys.path:
        sys.path.append(str(site))


def _parse_codes(raw: str) -> tuple[str, ...]:
    out: list[str] = []
    for part in raw.split(","):
        code = "".join(ch for ch in part.strip() if ch.isdigit())
        if code:
            out.append(code)
    return tuple(dict.fromkeys(out))


def _safe_bool(value: object) -> str:
    if value is None:
        return "unknown"
    return "yes" if bool(value) else "no"


def _print_candidate_rows(candidates: Iterable[object], limit: int) -> str:
    lines = ["Simple Radar candidates:"]
    count = 0
    for idx, row in enumerate(candidates, start=1):
        if idx > limit:
            break
        q = getattr(row, "q", None)
        simple = getattr(row, "simple_score", None)
        if q is None or simple is None:
            continue
        code = getattr(row, "code", q.ticker.split(".")[0])
        name = q.name_zh or q.name or code
        lines.append(
            f"#{idx:02d} {code} {name} | score={simple.total_score}/100 | "
            f"type={simple.stock_type} | {simple.volume_label} | {simple.chip_label}"
        )
        count += 1
    if count == 0:
        lines.append("No candidates passed the Simple Radar filters.")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    _bootstrap_legacy_venv()
    os.environ.setdefault("DISABLE_MYSQL_QUOTE_CACHE", "1")

    parser = argparse.ArgumentParser(description="Verify StockMonitor Simple Radar.")
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument(
        "--codes",
        default="",
        help="Optional comma-separated stock codes. Overrides scan pool for a fast smoke test.",
    )
    parser.add_argument(
        "--send-telegram-test",
        action="store_true",
        help="Send a short Telegram verification message plus top candidates.",
    )
    args = parser.parse_args(argv)

    from core.settings import load_config
    from integration.notify import send_raw_text
    from layer.market_layer import get_market_state
    from layer.scan_stock_layer import run_two_stage_scan, write_candidates_jsonl

    cfg = load_config()
    cfg = replace(cfg, ai_enabled=False, use_simple_mode=True, scan_top_n=max(1, args.limit))

    codes = _parse_codes(args.codes)
    if codes:
        cfg = replace(
            cfg,
            scan_pool_mode="etf_only",
            etf_fund_codes=(),
            market_scan_pool=codes,
        )

    print("Config:")
    print(f"  AI enabled: {cfg.ai_enabled}")
    print(f"  Simple mode: {cfg.use_simple_mode}")
    print(f"  Scan top N: {cfg.scan_top_n}")
    print(f"  Telegram configured: {_safe_bool(cfg.telegram_bot_token and cfg.telegram_chat_id)}")

    market = get_market_state(cfg)
    print("Market:")
    print(f"  TW: {market.tw_status} ({market.tw_market_score}/20)")
    print(f"  US: {market.us_status} ({market.us_market_score}/20)")
    print(f"  Risk: {market.risk_level}")

    candidates = run_two_stage_scan(cfg)
    path = write_candidates_jsonl(cfg, candidates)
    print(f"Saved: {path}")
    text = _print_candidate_rows(candidates, args.limit)
    print(text)

    if args.send_telegram_test:
        if not cfg.telegram_bot_token or not cfg.telegram_chat_id:
            print("Telegram: skipped, token or chat id is not configured.")
            return 2
        ok = send_raw_text(cfg, "StockMonitor Simple Radar verification\n\n" + text)
        if not ok:
            print("Telegram: send failed.")
            return 3
        print("Telegram: API send succeeded.")

    return 0 if candidates else 1


if __name__ == "__main__":
    os.chdir(ROOT)
    raise SystemExit(main())

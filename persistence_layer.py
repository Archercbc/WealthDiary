from __future__ import annotations

from typing import Any, Dict, Optional

from config import Config
from notion_layer import create_page
from processing_layer import QuantResult
from tg_notify import send as tg_send


def emit_console(q: QuantResult, analysis: Optional[str]) -> None:
    print(
        f"[{q.ticker}] {q.name} | 價格={q.price:.2f} RSI={q.rsi:.1f} "
        f"分數={q.score:.1f} | 停損={q.stop_loss:.2f} 目標={q.target_price:.2f} "
        f"量比={q.vol_ratio:.2f}x | {q.status_text}"
    )
    if analysis:
        print(f"  AI >> {analysis}\n")


def publish(
    cfg: Config,
    q: QuantResult,
    analysis: Optional[str],
    meta: Dict[str, Any],
) -> None:
    emit_console(q, analysis)
    notion_url: Optional[str] = None
    if analysis:
        notion_url = create_page(cfg, q, analysis, meta)
    tg_send(cfg, q, analysis, notion_url)

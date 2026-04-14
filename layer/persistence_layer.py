from __future__ import annotations

import json
import logging
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from config import Config
from integration.tg_notify import send as tg_send
from .processing_layer import QuantResult

logger = logging.getLogger(__name__)


def emit_console(q: QuantResult, analysis: Optional[str]) -> None:
    print(
        f"[{q.ticker}] {q.name} | 價格={q.price:.2f} RSI={q.rsi:.1f} "
        f"分數={q.score:.1f} | 停損={q.stop_loss:.2f} 目標={q.target_price:.2f} "
        f"量比={q.vol_ratio:.2f}x | {q.status_text}"
    )
    if analysis:
        print(f"  AI >> {analysis}\n")


def _quant_to_dict(q: QuantResult) -> Dict[str, Any]:
    d = asdict(q)
    d["signals"] = list(q.signals)
    return d


def _append_analysis_json(
    cfg: Config,
    q: QuantResult,
    analysis: Optional[str],
    meta: Dict[str, Any],
) -> None:
    root = Path(cfg.analysis_output_dir)
    try:
        root.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        logger.warning("無法建立分析輸出目錄 %s：%s", root, e)
        return

    path = root / "analysis_log.jsonl"
    record = {
        "saved_at": datetime.now(timezone.utc).isoformat(),
        "quant": _quant_to_dict(q),
        "analysis": analysis,
        "meta": meta,
    }
    line = json.dumps(record, ensure_ascii=False, default=str) + "\n"
    try:
        with path.open("a", encoding="utf-8") as f:
            f.write(line)
        logger.debug("已寫入分析紀錄：%s", path)
    except OSError as e:
        logger.error("寫入 JSON 紀錄失敗（%s）：%s", q.ticker, e)


def publish(
    cfg: Config,
    q: QuantResult,
    analysis: Optional[str],
    meta: Dict[str, Any],
) -> None:
    emit_console(q, analysis)
    if analysis:
        _append_analysis_json(cfg, q, analysis, meta)
    tg_send(cfg, q, analysis, meta=meta)

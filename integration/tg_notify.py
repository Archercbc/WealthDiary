from __future__ import annotations

import logging
import urllib.error
import urllib.parse
import urllib.request
from typing import Optional

from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

from config import Config
from layer.processing_layer import QuantResult

logger = logging.getLogger(__name__)


@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=2, max=10),
    retry=retry_if_exception_type((OSError, urllib.error.URLError)),
    reraise=False,
)
def _post(token: str, chat_id: str, text: str) -> None:
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    body = urllib.parse.urlencode(
        {"chat_id": chat_id, "text": text, "disable_web_page_preview": "true"}
    ).encode("utf-8")
    req = urllib.request.Request(url, data=body, method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        if resp.status != 200:
            raise RuntimeError(f"Telegram HTTP {resp.status}")


def _mode_label(meta: dict) -> str:
    modes = meta.get("modes", [])
    labels = []
    if "portfolio" in modes:
        labels.append("持倉")
    if "watchlist" in modes:
        labels.append("關注")
    if meta.get("from_market_scan"):
        labels.append("市場掃描")
    return "/".join(labels) if labels else "掃描"


def send(
    cfg: Config,
    q: QuantResult,
    analysis: Optional[str],
    meta: Optional[dict] = None,
) -> None:
    if not cfg.telegram_bot_token or not cfg.telegram_chat_id:
        logger.debug("略過 Telegram：Token 或 Chat ID 未設定")
        return

    meta = meta or {}
    label = _mode_label(meta)
    header = (
        f"[{label}] {q.name}（{q.ticker}）\n"
        f"評分 {q.score:.0f}/100 | 現價 {q.price:.2f}\n"
        f"停損 {q.stop_loss:.2f}  目標 {q.target_price:.2f}  量比 {q.vol_ratio:.2f}x"
    )
    parts = [header]
    if q.signals:
        parts.append("信號：" + "、".join(q.signals[:5]))
    if analysis:
        snippet = analysis.strip().replace("\n\n", "\n")
        parts.append(snippet[:600] + ("…" if len(snippet) > 600 else ""))

    try:
        _post(cfg.telegram_bot_token, cfg.telegram_chat_id, "\n".join(parts))
    except Exception:
        logger.exception("Telegram 最終發送失敗")

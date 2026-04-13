from __future__ import annotations

import logging
import urllib.error
import urllib.parse
import urllib.request
from typing import Optional

from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

from config import Config
from processing_layer import QuantResult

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


def send(
    cfg: Config,
    q: QuantResult,
    analysis: Optional[str],
    notion_url: Optional[str],
) -> None:
    if not cfg.telegram_bot_token or not cfg.telegram_chat_id:
        logger.debug("略過 Telegram：Token 未設定")
        return
    parts = [f"📊 {q.name}（{q.ticker}）評分 {q.score:.1f} | 停損 {q.stop_loss:.2f} → 目標 {q.target_price:.2f}"]
    if analysis:
        snippet = analysis.replace("\n", " ")
        parts.append(snippet[:200] + ("…" if len(snippet) > 200 else ""))
    if notion_url:
        parts.append(notion_url)
    try:
        _post(cfg.telegram_bot_token, cfg.telegram_chat_id, "\n".join(parts))
    except Exception:
        logger.exception("Telegram 最終發送失敗")

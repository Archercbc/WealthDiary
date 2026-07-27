"""Telegram 通知與 Bot 長輪詢（合併 tg_notify、telegram_bot）。"""
from __future__ import annotations

import json
import re
import time



import logging

import urllib.error

import urllib.parse

import urllib.request

from typing import Any, Dict, List, Optional



from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential



from config import Config
from integration.notion_layer import PortfolioEntry, read_portfolio
from layer.signals_stock_layer import QuantResult, calc_position



logger = logging.getLogger(__name__)



_TELEGRAM_MAX = 3900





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





def _split_chunks(text: str, limit: int = _TELEGRAM_MAX) -> List[str]:

    if len(text) <= limit:

        return [text]

    chunks: List[str] = []

    rest = text

    while rest:

        if len(rest) <= limit:

            chunks.append(rest)

            break

        cut = rest.rfind("\n", 0, limit)

        if cut < limit // 2:

            cut = limit

        chunks.append(rest[:cut].rstrip())

        rest = rest[cut:].lstrip()

    return chunks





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





def _compact_header(

    q: QuantResult,

    meta: dict,

    trader_snapshot: Optional[Dict[str, Any]],

    recommend_rank: Optional[int],

) -> str:

    tp = (trader_snapshot or {}).get("trade_plan") or {}

    pat = tp.get("pattern_label_zh") or "—"

    sb = tp.get("score_breakdown") or {}

    tech_norm = sb.get("technical_normalized_0_100")

    if tech_norm is None:

        tech_norm = int(round(min(100.0, max(0.0, float(q.score_tech) / 75.0 * 100.0))))

    code = q.ticker.split(".")[0]

    zh = (q.name_zh or "").strip()

    nm = zh or q.name

    if recommend_rank is not None:

        lead = f"📌【今日推薦 #{recommend_rank}】{nm} {code}（{nm}）"

    else:

        lead = f"📌【交易計畫】{nm} {code}（{nm}）"

    label = _mode_label(meta)

    return (

        f"[{label}]\n"

        f"{lead}\n"

        f"現價：{q.price:.2f}｜綜合{q.score:.0f}/100（技{q.score_tech:.0f}/75+基{q.score_fund:.0f}/25）｜"

        f"技術換算{tech_norm}/100｜型態：{pat}\n"

        f"量比 {q.vol_ratio:.2f}x｜停損 {q.stop_loss:.2f}｜目標 {q.target_price:.2f}"

    )





def format_report_message(

    q: QuantResult,

    analysis: Optional[str],

    meta: Optional[dict] = None,

    *,

    max_analysis_chars: int = 12000,

    trader_snapshot: Optional[Dict[str, Any]] = None,

    recommend_rank: Optional[int] = None,

) -> str:

    meta = meta or {}

    body = (analysis or "").strip()

    if body.startswith("📌【") and "①【結論】" in body:

        cap = max_analysis_chars

        return body[:cap] + ("…" if len(body) > cap else "")



    header = _compact_header(q, meta, trader_snapshot, recommend_rank)

    parts = [header]

    if q.signals:

        parts.append("信號：" + "、".join(q.signals[:8]))

    if body:

        snippet = body.replace("\n\n", "\n")

        cap = max_analysis_chars

        parts.append(snippet[:cap] + ("…" if len(snippet) > cap else ""))

    elif not body:

        if meta.get("quant_only"):

            parts.append("（排程僅量化快照；完整交易計畫請用 Telegram：/my_stock 代號 或 /analyze 代號）")

        else:

            parts.append("（未產生 AI 交易計畫：可能未達分數門檻或未啟用 AI）")

    return "\n\n".join(parts)


def _quant_rule_action_hints(q: QuantResult) -> List[str]:
    """規則式操作提示（非 AI）：買賣參考用。"""
    hints: List[str] = []
    below_ma20 = False
    try:
        ma20 = float(q.extra.get("ma20") or 0)
        if ma20 > 0 and q.price < ma20:
            below_ma20 = True
    except (TypeError, ValueError):
        pass
    if q.score < 30 and below_ma20:
        hints.append("⚠ 考慮減碼")
    if q.score > 60 and q.vol_ratio > 1.5:
        hints.append("✓ 可加碼")
    if q.price > 1e-6:
        dist = abs(q.price - q.stop_loss) / q.price * 100.0
        if dist < 3.0:
            hints.append("🔴 接近停損，注意")
    return hints


def format_quant_snapshot_block(
    q: QuantResult,
    *,
    avg_cost: Optional[float] = None,
    label: str = "持倉",
    cfg: Optional[Any] = None,
) -> str:
    """單檔量化：停損／月線／成本＋規則式操作建議（不含 AI）。"""
    code = q.ticker.split(".")[0]
    nm = (q.name_zh or q.name or code)
    alerts: List[str] = []
    if q.price <= q.stop_loss + 1e-6:
        alerts.append("⚠觸及建議停損參考")
    try:
        ma20 = float(q.extra.get("ma20") or 0)
        if ma20 > 0 and q.price < ma20:
            alerts.append("⚠收盤低於月線參考")
    except (TypeError, ValueError):
        pass
    pnl = ""
    if avg_cost is not None and avg_cost > 0:
        pnl = f" 成本損益 {(q.price - avg_cost) / avg_cost * 100:+.1f}%"
    al = f" {' '.join(alerts)}" if alerts else ""
    act = _quant_rule_action_hints(q)
    act_line = f"\n操作建議（規則）：{' '.join(act)}" if act else ""
    pos_line = ""
    if cfg is not None and getattr(cfg, "total_capital", 0) and cfg.total_capital > 0:
        pa = calc_position(
            float(q.price),
            float(q.stop_loss),
            float(cfg.total_capital),
            risk_pct=float(cfg.capital_per_trade_pct),
        )
        lots = int(pa.get("lots") or 0)
        if lots > 0:
            ml = pa.get("max_loss")
            pos_line = f"\n建議張數：{lots} 張（最大虧損 {float(ml):,.0f} 元）"
        else:
            pos_line = f"\n部位：{pa.get('note', '—')}"
    return (
        f"[{label}] {code} {nm}\n"
        f"現價 {q.price:.2f}｜綜合{q.score:.0f} 技{q.score_tech:.0f}/基{q.score_fund:.0f}｜"
        f"RSI {q.rsi:.0f} 量比{q.vol_ratio:.2f}x\n"
        f"停損 {q.stop_loss:.2f} 目標 {q.target_price:.2f}{pnl}{al}{pos_line}{act_line}"
    )


def send_raw_text(cfg: Config, text: str) -> bool:
    if not cfg.telegram_bot_token or not cfg.telegram_chat_id:
        logger.debug("略過 Telegram：Token 或 Chat ID 未設定")
        return False
    if not text.strip():
        return False
    try:
        for chunk in _split_chunks(text):
            _post(cfg.telegram_bot_token, cfg.telegram_chat_id, chunk)
        return True
    except Exception:
        logger.exception("Telegram 發送失敗（raw）")
        return False





def send(

    cfg: Config,

    q: QuantResult,

    analysis: Optional[str],

    meta: Optional[dict] = None,

    *,

    trader_snapshot: Optional[Dict[str, Any]] = None,

    recommend_rank: Optional[int] = None,

) -> None:

    if not cfg.telegram_bot_token or not cfg.telegram_chat_id:

        logger.debug("略過 Telegram：Token 或 Chat ID 未設定")

        return

    meta = meta or {}

    if meta.get("quant_only"):

        ml = meta.get("modes") or []

        lbl = "持倉" if "portfolio" in ml else "關注"

        text = format_quant_snapshot_block(

            q,

            avg_cost=meta.get("portfolio_avg_cost"),

            label=lbl,

            cfg=cfg,

        )

    else:

        text = format_report_message(

            q,

            analysis,

            meta=meta,

            trader_snapshot=trader_snapshot,

            recommend_rank=recommend_rank,

        )

    try:

        for chunk in _split_chunks(text):

            _post(cfg.telegram_bot_token, cfg.telegram_chat_id, chunk)

    except Exception:

        logger.exception("Telegram 最終發送失敗")


def send_market_scan_leaderboard(cfg: Config, top_rows: list, *, limit: int = 10) -> None:
    """每日第一則：市場掃描排行榜（無 AI，僅程式分數）。"""
    if not cfg.telegram_bot_token or not cfg.telegram_chat_id:
        logger.debug("略過排行榜：Telegram 未設定")
        return
    if not top_rows:
        return
    if getattr(cfg, "use_simple_mode", False):
        lines = [
            "今日股票雷達 Top {}".format(min(limit, len(top_rows))),
            "",
        ]
        for i, row in enumerate(top_rows[:limit], start=1):
            q = getattr(row, "q", None)
            simple = getattr(row, "simple_score", None)
            if q is None or simple is None:
                continue
            code = getattr(row, "code", q.ticker.split(".")[0])
            nm = q.name_zh or q.name or code
            lines.append(f"【今日候選 #{i}】{code} {nm}")
            lines.append(f"總分：{simple.total_score} / 100")
            lines.append(f"類型：{simple.stock_type}")
            lines.append(f"均線：{simple.ma_label}")
            lines.append(f"量能：{simple.volume_label}")
            lines.append(f"籌碼：{simple.chip_label}")
            lines.append(f"結論：{simple.conclusion}")
            lines.append("")
        text = "\n".join(lines).rstrip()
        try:
            for chunk in _split_chunks(text):
                _post(cfg.telegram_bot_token, cfg.telegram_chat_id, chunk)
        except Exception:
            logger.exception("Telegram Simple Radar 發送失敗")
        return
    lines = [
        "📊 今日市場掃描（兩階段精篩）",
        f"候選池 Top {min(limit, len(top_rows))}（精篩分=Stage B 加權，非純綜合分）",
        "",
    ]
    for i, row in enumerate(top_rows[:limit], start=1):
        q = getattr(row, "q", None)
        if q is None:
            continue
        code = getattr(row, "code", q.ticker.split(".")[0])
        nm = (q.name_zh or q.name or code)
        rscore = getattr(row, "stage_b_score", 0.0)
        sar = getattr(row, "stage_a_reasons", None) or []
        sbn = getattr(row, "stage_b_notes", None) or []
        sigs = list(q.signals)[:5] if q.signals else []
        why_parts: List[str] = []
        why_parts.extend(str(x) for x in sar[:4])
        why_parts.extend(str(x) for x in sbn[:4])
        if sigs:
            why_parts.append("信號：" + "、".join(sigs))
        why = "｜".join(why_parts) if why_parts else "—"
        lines.append(
            f"#{i} {code} {nm}  精篩{rscore:.0f}  綜合{q.score:.0f}  "
            f"技{q.score_tech:.0f}/基{q.score_fund:.0f}  量比{q.vol_ratio:.2f}x  RSI{q.rsi:.0f}"
        )
        lines.append(f"   └ {why}")
    text = "\n".join(lines)
    try:
        for chunk in _split_chunks(text):
            _post(cfg.telegram_bot_token, cfg.telegram_chat_id, chunk)
    except Exception:
        logger.exception("Telegram 排行榜發送失敗")



# --- Telegram Bot 長輪詢 ---
_API = "https://api.telegram.org"


def _get(token: str, method: str, params: dict[str, Any]) -> dict[str, Any]:
    q = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
    url = f"{_API}/bot{token}/{method}?{q}"
    req = urllib.request.Request(url, headers={"User-Agent": "TrendMasterBot/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = resp.read().decode("utf-8")
    return json.loads(raw)


def _post_message(token: str, chat_id: int | str, text: str) -> None:
    url = f"{_API}/bot{token}/sendMessage"
    for chunk in _split_chunks(text):
        body = urllib.parse.urlencode(
            {
                "chat_id": str(chat_id),
                "text": chunk,
                "disable_web_page_preview": "true",
            }
        ).encode("utf-8")
        req = urllib.request.Request(url, data=body, method="POST")
        with urllib.request.urlopen(req, timeout=45) as resp:
            if resp.status != 200:
                raise RuntimeError(f"sendMessage HTTP {resp.status}")


def _help_text() -> str:
    return (
        "TrendMaster 指令（排程不自動跑持股 AI；在此觸發才跑）：\n"
        "/my_stock — 持倉量化摘要（無 AI）\n"
        "/my_stock 2330 — 持倉單檔（達分數門檻才跑 AI，不強制長文）\n"
        "/analyze 2382 — 關注／非持倉：強制 AI，供是否買進參考\n"
        "/top — 今日候選池 Top10（讀 candidates.jsonl）\n"
        "/top 3 — 候選前 3 名各產一份 AI 交易計畫\n"
        "/why 3017 — 同 /analyze（解釋用）\n"
        "/watchlist — 關注清單量化摘要（無 AI）\n"
        "/scan — 即時市場掃描命中代號（scanner_layer）\n"
        "/risk — 持倉風險摘要\n"
        "/report 2330 — 同 /analyze\n"
        "/help — 本說明"
    )


def _dispatch(
    cfg: Config,
    text: str,
    *,
    portfolio_snapshot: tuple[tuple[str, ...], dict[str, PortfolioEntry]] | None = None,
) -> str:
    from core.pipeline import (
        cmd_analyze_ticker,
        cmd_market_scan_codes,
        cmd_portfolio_quant_summary,
        cmd_risk_summary,
        cmd_top_n_plans,
        cmd_top_scan_list,
        cmd_watchlist_quant_summary,
    )

    line = (text or "").strip()
    if not line:
        return _help_text()
    parts = line.split()
    cmd = parts[0].lower()
    arg = parts[1] if len(parts) > 1 else ""

    if cmd in ("/help", "/start"):
        return _help_text()
    if cmd == "/scan" or cmd == "/scan_ai":
        return cmd_market_scan_codes(cfg)
    if cmd == "/my_stock":
        if not arg:
            return cmd_portfolio_quant_summary(
                cfg, send_telegram=False, portfolio=portfolio_snapshot
            )
        code = re.sub(r"\D", "", arg)
        if not code:
            return "請輸入：/my_stock 2330"
        return cmd_analyze_ticker(
            cfg, code, send_telegram=False, portfolio=portfolio_snapshot
        )
    if cmd == "/watchlist":
        return cmd_watchlist_quant_summary(cfg, send_telegram=False)
    if cmd == "/risk":
        return cmd_risk_summary(cfg, portfolio=portfolio_snapshot)
    if cmd in ("/analyze", "/why", "/report"):
        code = re.sub(r"\D", "", arg)
        if not code:
            return f"請輸入：{cmd} 2330"
        return cmd_analyze_ticker(
            cfg, code, send_telegram=False, portfolio=portfolio_snapshot
        )
    if cmd == "/top":
        if arg.isdigit():
            return cmd_top_n_plans(cfg, int(arg))
        lim = 10
        if arg:
            try:
                lim = int(arg)
            except ValueError:
                lim = 10
        return cmd_top_scan_list(cfg, limit=lim)
    return _help_text()


def run_bot_polling(cfg: Config) -> None:
    token = cfg.telegram_bot_token
    if not token:
        raise RuntimeError("未設定 TELEGRAM_BOT_TOKEN")

    offset: Optional[int] = None
    logger.info("Telegram bot 輪詢啟動（Ctrl+C 結束）")
    while True:
        try:
            params: dict[str, Any] = {"timeout": 50}
            if offset is not None:
                params["offset"] = offset
            data = _get(token, "getUpdates", params)
            if not data.get("ok"):
                logger.warning("getUpdates 非 ok：%s", data)
                time.sleep(3)
                continue
            batch = data.get("result", [])
            pf_snap = read_portfolio(cfg) if batch else None
            for upd in batch:
                offset = int(upd["update_id"]) + 1
                msg = upd.get("message") or upd.get("edited_message")
                if not msg:
                    continue
                chat = msg.get("chat") or {}
                chat_id = chat.get("id")
                text = msg.get("text") or ""
                if chat_id is None:
                    continue
                try:
                    reply = _dispatch(cfg, text, portfolio_snapshot=pf_snap)
                    _post_message(token, chat_id, reply)
                except Exception:
                    logger.exception("處理訊息失敗")
        except urllib.error.URLError as e:
            logger.warning("網路中斷，3 秒後重試：%s", e)
            time.sleep(3)
        except KeyboardInterrupt:
            logger.info("Telegram bot 結束")
            break

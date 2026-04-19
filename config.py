from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Tuple


@dataclass(frozen=True)
class Config:
    mode: str
    ollama_host: str
    ollama_model: str
    score_threshold: float
    yfinance_period: str
    schedule_hour: int
    schedule_minute: int
    schedule_days_of_week: str
    finmind_token: Optional[str]

    # ── Notion ──────────────────────────────────────────────────────
    notion_token: Optional[str]
    notion_portfolio_db_id: Optional[str]   # 讀：目前持股
    notion_ticker_prop: str                 # 持股代號欄（未設 NOTION_PORTFOLIO_CODE_PROP 時）
    notion_portfolio_code_prop: Optional[str]   # 持股 DB 代號欄；None 則用 notion_ticker_prop
    notion_portfolio_shares_prop: str       # 持股：股數（可為 number 或 formula 數值）
    notion_portfolio_avg_cost_prop: str     # 持股：平均成本
    notion_portfolio_note_prop: str         # 持股：備註

    # ── Telegram ────────────────────────────────────────────────────
    telegram_bot_token: Optional[str]
    telegram_chat_id: Optional[str]

    # AI 分析 JSON 輸出目錄（相對於工作目錄）
    analysis_output_dir: str

    # ── 其他 ────────────────────────────────────────────────────────
    database_url: Optional[str]
    log_level: str

    # ── 股票清單（Notion 未設定時的 .env fallback）──────────────────
    watchlist: Tuple[str, ...]
    portfolio: Tuple[str, ...]

    # ── 市場掃描 ────────────────────────────────────────────────────
    market_scan_pool: Tuple[str, ...]   # 手動指定掃描母體
    scan_top_n: int                     # 兩階段後寫入候選池／合併監控名單之前 N 名（預設 20）
    sector_keywords: Tuple[str, ...]    # 從 TWSE 自動篩股的產業關鍵字

    # 兩階段掃描（無 AI）：Stage A 粗篩 → Stage B 精篩 → 候選池 → 僅 Top K 跑 AI
    stage_a_min_score: float            # Stage A：綜合分（純技術時即 score_tech）下限
    stage_a_min_vol_ratio: float        # Stage A：量比下限（對 MA5）
    ai_max_per_run: int                 # 市場掃描來源每日最多幾檔跑 Ollama
    scan_top_ai_min: int                # 精篩榜至少前 N 名強制產出完整 AI（與 ai_max_per_run 取大）
    scan_stage_a_workers: int           # Stage A 並行執行緒（僅技術）
    scan_stage_b_workers: int           # Stage B 並行執行緒（基本面）
    stage_b_ma60_bonus: float           # MA60 上升加分
    stage_b_ma60_penalty: float         # MA60 未上升扣分
    stage_b_near_52w_ratio: float       # 價格／52 週高 ≥ 此值視為追高分險，扣分
    stage_b_near_52w_penalty: float
    stage_b_pe_high: float              # PE 超過此值扣分
    stage_b_pe_high_penalty: float
    stage_b_pe_extreme: float           # PE 超過此值重扣
    stage_b_pe_extreme_penalty: float
    stage_b_eps_negative_penalty: float # EPS（TTM）為負時扣分

    # Ollama 生成參數
    ollama_num_predict: int
    ollama_temperature: float
    ai_cache_enabled: bool

    # ── 功能開關 ────────────────────────────────────────────────────
    news_enabled: bool
    chip_data_enabled: bool

    # 投資風格（供 AI 決策參考）：swing=波段, long=長抱
    user_trading_style: str

    # ── 2.0 本地快取與掃描歷史 ─────────────────────────────────────
    sqlite_quote_cache_enabled: bool   # SQLite 日線（與 MySQL 相同收盤新鮮度規則）
    sqlite_cache_path: str             # 相對工作目錄或絕對路徑（日線／基本面／新聞共用）
    sqlite_aux_cache_enabled: bool     # 基本面與新聞 JSON 快取（同一路徑）
    news_cache_ttl_seconds: int        # 新聞快取有效秒數（基本面以台北曆日為鍵）
    scan_history_enabled: bool         # MySQL scan_history 寫入兩階段掃描結果

    # Factor Zoo + 截面 Z + IC 權重（兩階段掃描可選；單檔分析仍用規則技術分）
    factor_ic_scoring_enabled: bool    # True：Stage A/B 技術分改為 IC 線性組合（母體內截面 Z）
    factor_ic_weights_path: str        # JSON：因子名 → 權重（未出現的因子用內建預設）

    # 部位與 IC 自動更新
    capital_per_trade_pct: float       # 每筆最大風險佔總資金比例（固定風險模型）
    total_capital: float               # 總可用資金（台幣）；0 = 不計算張數
    ic_auto_update_enabled: bool       # 排程結束後自動回填報酬並執行 IC 校準

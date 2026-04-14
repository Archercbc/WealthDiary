# Stock Monitor — 完整設置指南

## 系統架構

```
Layer 1: Data Fetcher
  yfinance (行情/基本面)  ←→  TWSE OpenAPI (本益比/籌碼/公司清單)
  Google News RSS          ←→  Notion（僅持股 DB）

Layer 2: Feature Builder（`layer/`）
  processing_layer   技術指標（MA/RSI/MACD/KD/ATR/布林/OBV）
  fundamental_layer  基本面（PE/EPS/ROE/殖利率）
  chip_layer         籌碼面（外資/投信/自營商買賣超）
  news_layer         近期新聞標題（yfinance + Google News RSS）

Layer 3: Decision Engine（`core/` + `layer/`）
  core/decision_payload   固定 JSON 結構，含技術/基本/籌碼/新聞/持倉成本
  layer/ai_layer          Ollama 本地 LLM → 7 點結構化分析

Layer 4: Notification & Persistence（`integration/` + `layer/`）
  integration/tg_notify          Telegram Bot 推播
  layer/persistence_layer        AI 分析寫入 `output/analysis_log.jsonl`
  integration/notion_layer       僅讀取持股 DB
```

---

## 前置需求

| 軟體 | 版本 | 備註 |
|------|------|------|
| Python | 3.11+ | 建議使用 venv |
| Ollama | 最新 | https://ollama.com |
| Git | 任意 | 選用 |

```bash
# 建立虛擬環境
python -m venv venv
venv\Scripts\activate      # Windows
source venv/bin/activate   # macOS/Linux

pip install -r requirements.txt
```

---

## Ollama 設定（必要）

```bash
# 安裝模型（二選一）
ollama pull gemma3:12b      # 快，適合一般機器（8GB VRAM）
ollama pull gemma4:26b      # 最佳品質（需 16GB+ VRAM）

# 確認執行
ollama serve
```

`.env` 對應設定：
```
OLLAMA_HOST=http://127.0.0.1:11434
OLLAMA_MODEL=gemma3:12b
```

---

## Notion 設定（選用，建議用於持股）

### 為什麼用 Notion？

可在 Notion 維護持倉與成本；**關注清單改由 `.env` 的 `WATCHLIST` 設定**。  
AI 分析結果會寫入本機 **`output/analysis_log.jsonl`**，並透過 Telegram 推播，不再寫回 Notion。

### Step 1：建立 Notion Integration

1. 前往 https://www.notion.so/my-integrations
2. 點「**+ New integration**」
3. 填入名稱（例如 `StockMonitor`）、選擇 Workspace
4. 建立後，複製 **Internal Integration Secret**（`secret_` 開頭）
   → 這就是 `NOTION_TOKEN`

### Step 2：建立持股資料庫

#### 持股資料庫（NOTION_PORTFOLIO_DB_ID）

在 Notion 建立一個全頁資料庫，欄位如下：

| 欄位名稱 | 類型 | 說明 |
|---------|------|------|
| **代號** | **Title** | 股票代號（純數字，例如 `2330`）|
| 持股數 | Number | 目前持有張數或股數 |
| 均價 | Number | 平均成本（元） |
| 備註 | Rich text | 自由備註 |

> 欄位「代號」**必須是 Title 欄位**（每個 DB 的第一個欄位）。
> 若你想用其他名稱，在 `.env` 設定 `NOTION_TICKER_PROP=你的欄位名`。

範例資料：
```
代號   持股數   均價    備註
2330   3000    580.00  台積電長抱
0050   5000    148.00  定期定額
```

欄位名稱若與上表不同，可用 `NOTION_PORTFOLIO_*` 與 `NOTION_TICKER_PROP` 覆寫（見 `.env.example`）。

### Step 3：將 Integration 與持股資料庫連結

資料庫（右上角 `...` → `Connect to` → 選你的 Integration）需連結一次。

### Step 4：取得持股 Database ID

1. 在 Notion 中用瀏覽器打開資料庫（全頁模式）
2. URL 格式：
   ```
   https://www.notion.so/yourworkspace/XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX?v=...
   ```
3. 複製 `?v=` 前的 32 位 Hex 字串（可含或不含 `-`）
   → 這就是 `NOTION_PORTFOLIO_DB_ID`

---

## Telegram Bot 設定（推播通知）

### Step 1：建立 Bot

1. 在 Telegram 搜尋 `@BotFather`
2. 輸入 `/newbot`，依指示填入機器人名稱和 username
3. BotFather 會給你一串 Token → 這是 `TELEGRAM_BOT_TOKEN`
   格式：`1234567890:ABCdefGHIjklMNOpqrsTUVwxyz`

### Step 2：取得 Chat ID

1. 先對你的 Bot 發一則任意訊息
2. 在瀏覽器開啟：
   ```
   https://api.telegram.org/bot{你的TOKEN}/getUpdates
   ```
3. 找 `"chat":{"id": 123456789}` → 這是 `TELEGRAM_CHAT_ID`

> 若要發送到**群組**，Chat ID 會是負數（例如 `-1001234567890`）。
> 需先將 Bot 加入群組並賦予發送訊息權限。

---

## FinMind 設定（選用，強化財務資料）

FinMind 提供更完整的台股財報、籌碼資料。

1. 前往 https://finmindtrade.com/
2. 免費註冊（每日有 API 呼叫限制）
3. 個人頁面 → **API Token**
   → 這是 `FINMIND_TOKEN`

---

## 如何避免掃描 1800 支股票

本系統提供三層機制，自動縮小掃描範圍，不需手動維護大清單：

### 層級 1：Notion 持股 + `.env` 關注（最精準）
系統從 Notion 讀取持倉，並合併 `WATCHLIST` 中的代號，只掃描你設定的股票。

### 層級 2：SECTOR_KEYWORDS 產業自動篩選
系統從 TWSE / TPEx 公開公司清單自動篩出目標產業的股票。
例如，設定 `SECTOR_KEYWORDS=半導體,光電,電腦` 後，系統會自動找到約 50∼120 支相關個股作為掃描母體。

支援的產業關鍵字（直接對應 TWSE 產業別欄位）：
```
半導體       → 聯發科、日月光、穩懋等
光電         → 億光、台達電光通訊部門等
電腦及週邊設備→ 廣達、緯創等
電子零組件   → 國巨、大立光等
網路通訊     → 智邦、中磊等
```

### 層級 3：技術條件篩選（三關卡 + 次要訊號）
若未設定 `SECTOR_KEYWORDS` 且 `MARKET_SCAN` 為空，掃描母體為 0，**市場掃描命中永遠為 0**。

每檔須先同時滿足 **三關卡**（多頭排列、收盤在月線之上、成交量 ≥ 20 日均量 × 約 1.15），
通過後再從下列次要條件中至少命中 **3** 條，才會進入當日掃描名單（並取前 `SCAN_TOP_N`）：
- 20 日量比 > 1.5、收盤 > MA20、RSI(14) > 50、KD 黃金交叉、MA5 > MA20

掃描迴圈內建短暫間隔，降低對行情來源的連續請求頻率。

---

## 完整 .env 設定範例

```env
# ── 執行模式 ──────────────────────────────────────────────────────
RUN_MODE=once          # once = 執行一次，schedule = 每日排程
SCORE_THRESHOLD=45     # AI 分析觸發門檻；持倉自動豁免此門檻

# ── Ollama（必要）─────────────────────────────────────────────────
OLLAMA_HOST=http://127.0.0.1:11434
OLLAMA_MODEL=gemma3:12b   # 或 gemma4:26b（需更多 VRAM）

# ── 資料抓取 ──────────────────────────────────────────────────────
YFINANCE_PERIOD=14mo   # 歷史資料長度（建議 8mo∼14mo）

# ── 排程設定（RUN_MODE=schedule 時生效）──────────────────────────
SCHEDULE_HOUR=14       # 每日幾點執行
SCHEDULE_MINUTE=35
SCHEDULE_DAYS=mon-fri  # 週一∼週五

# ── Notion（選用，持股 DB）──────────────────────────────────────
NOTION_TOKEN=secret_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
NOTION_PORTFOLIO_DB_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
NOTION_TICKER_PROP=代號

# ── 股票清單（關注用 WATCHLIST；未用 Notion 持倉時可設 PORTFOLIO）──
# 純數字代號，逗號分隔，系統會自動嘗試 .TW 再試 .TWO
# PORTFOLIO=2330,0050,00919,00878
# WATCHLIST=2382,3037,2455

# ── 市場掃描 ──────────────────────────────────────────────────────
# 自動從 TWSE/TPEx 篩出產業股票（留空則不做產業掃描）
SECTOR_KEYWORDS=半導體,光電,電腦及週邊設備

# 手動補充掃描母體（與 SECTOR_KEYWORDS 合併）
# MARKET_SCAN=2330,2382,3034,6669

# 掃描結果取前 N 名
SCAN_TOP_N=20

# ── Telegram（推播）──────────────────────────────────────────────
TELEGRAM_BOT_TOKEN=1234567890:ABCdefGHIjklMNOpqrsTUVwxyz
TELEGRAM_CHAT_ID=123456789    # 個人 Chat ID；群組為負數

# AI 分析 JSON 輸出目錄（預設 output/analysis_log.jsonl）
# ANALYSIS_OUTPUT_DIR=output

# ── FinMind（選用）────────────────────────────────────────────────
# FINMIND_TOKEN=xxxxxxxxxxxxxxxx

# ── 功能開關 ──────────────────────────────────────────────────────
NEWS_ENABLED=true        # 抓取近期新聞（yfinance + Google News RSS）
CHIP_DATA_ENABLED=true   # 抓取 TWSE 三大法人籌碼（僅上市股有效）

# ── 其他 ──────────────────────────────────────────────────────────
LOG_LEVEL=INFO           # DEBUG / INFO / WARNING
```

---

## 執行方式

```bash
# 啟動虛擬環境
venv\Scripts\activate    # Windows

# 單次執行
python main.py --once

# 進入每日排程（阻塞，依 SCHEDULE_HOUR / SCHEDULE_MINUTE 自動執行）
python main.py --schedule
```

---

## 資料流說明

```
[Notion 持股 DB]  ──┐
[.env WATCHLIST]  ──┤  core.pipeline.run_pipeline()
[市場掃描]        ──┘
        │
        ▼ （每檔執行一次）
  fetch_quote()         行情 K 線（yfinance，.TW 自動切 .TWO）
  fetch_fundamental()   基本面（TWSE OpenAPI + yfinance）
  analyze()             技術指標 + 評分
  fetch_news()          近期新聞（yfinance + Google News RSS）
  fetch_chip_data()     三大法人（TWSE T86，僅上市）
        │
        ▼
  build_decision_payload()  → 固定 JSON（技術/基本/籌碼/新聞/成本）
  generate_analysis()       → Ollama LLM → 7 點結構化分析
        │
        ▼
  append JSONL     → `output/analysis_log.jsonl`（有 AI 分析時）
  tg_send()        → Telegram 推播
```

---

## 常見問題

### Q: 3324.TW 等上櫃股找不到報價？
A: 系統會自動嘗試 `.TWO` 後綴，無需手動設定。

### Q: Notion 讀取失敗？
A: 確認 Integration 已與資料庫「Connect」，且 `NOTION_TICKER_PROP` 與欄位名稱一致。

### Q: 籌碼資料顯示「不可用」？
A: 三大法人資料僅限 TWSE 上市股、收盤後約 1 小時才可取得。上櫃股(.TWO)暫不支援。

### Q: Ollama 回應很慢？
A: 換用較小模型（例如 `gemma3:4b`），或縮短 `YFINANCE_PERIOD`，並確保 `num_predict` 不超過 800。

### Q: 如何只推播市場掃描命中的股票？
A: 目前掃描命中的股票在 Telegram 訊息中會標示「市場掃描」標籤，可依此篩選。

---

## 安全提醒

- `.env` 含有敏感 Token，**永遠不要提交到公開 Git 倉庫**
- 確認 `.gitignore` 中包含 `.env`
- 若不慎洩漏 Telegram Bot Token，立刻至 @BotFather 使用 `/revoke` 撤銷
- 若不慎洩漏 Notion Token，至 Notion Integration 設定頁面重新生成

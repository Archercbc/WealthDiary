# TrendMaster AI｜台股量化偵測與本機 LLM 分析

本專案以 **Python** 串接 **yfinance** 報價、自訂 **量化評分**、選用 **新聞／籌碼／基本面** 資料，經 **Ollama** 本機模型產出交易計畫文字；可自 **Notion** 讀取持股、以 **Telegram** 推播排程結果並支援 **指令式 Bot**（長輪詢）。**完整模組說明、環境變數、資料流與除錯**請見 **[專案技術.md](./專案技術.md)**。

> **免責聲明**：本系統僅供學習與研究用途，不構成任何投資建議。證券交易具風險，使用者應自行判斷並承擔損益。

---

## 第一次使用（建議順序）

若你是**第一次**在本機跑這套系統，建議照下面順序做一次；完成後再用「快速開始」裡的指令日常操作。

| 步驟 | 做什麼 | 說明 |
|------|--------|------|
| 1 | 安裝 **Python 3.10+** | 需已加入 PATH。 |
| 2 | 建立並啟用 **venv** | 見下方 [快速開始 → 虛擬環境](#1-建立並啟用虛擬環境)。 |
| 3 | **`pip install -r requirements.txt`** | 與現行程式碼對齊的相依清單在專案根目錄。 |
| 4 | 複製 **`.env.example` → `.env`** | **必改**：`OLLAMA_HOST`、`OLLAMA_MODEL`（名稱須與本機 `ollama list` 一致）。**選填**：`TELEGRAM_*`、`NOTION_*`、持倉／關注清單、`SECTOR_KEYWORDS` 等。 |
| 5 | 安裝並啟動 **Ollama**，拉模型 | 安裝 [Ollama](https://ollama.com/) 後執行例如 `ollama pull gemma3:12b`（實際以你在 `.env` 設定的 `OLLAMA_MODEL` 為準）。 |
| 6 | **（建議）台股中文名冊** | 將對照表放在 **`data/tw_stock_names.json`**。若沒有檔案，程式會警告並暫用 yfinance 英文名。可自 TWSE/TPEx 重建：在專案根目錄執行 `python -c "from layer.l1_data import refresh_cache_from_api; print('筆數', refresh_cache_from_api())"`。可選：再跑 `python scripts/build_tw_stock_map.py` 產生 **`data/tw_stock_map.json`**。 |
| 7 | **（選用）MySQL** | 若要用 **`scan_history`**、**`--backfill-returns`**、**`--run-ic-calibration`** 等，請設定 `MYSQL_HOST`、`MYSQL_USER`、`MYSQL_PASSWORD`、`MYSQL_DATABASE` 或單一 **`DATABASE_URL`**（格式見 `.env.example`）。未設定時行情仍可主要靠 **yfinance** 與 **SQLite**（`SQLITE_CACHE_PATH`）。 |
| 8 | **第一次跑主流程** | **`python main.py --once`**：市場掃描、候選寫入 `output/candidates.jsonl`、持倉／關注量化快照、條件符合時呼叫 AI 等（實際行為依 `.env`）。**不必**先建歷史回測；有 MySQL 時當次掃描也會寫入 `scan_history`。 |
| 9 | **（選用）一鍵歷史回測／IC 準備** | 需 MySQL 與股池：**`python main.py --history-backtest`** 會以 **yfinance 真實日線** 建 **`scan_history`**、回填 **T+5／T+20**、再（預設）寫 **IC 權重**；可加 **`--no-ic`**、**`--lookback`**、**`--history-returns-limit`**。進階仍可拆成 **`--backfill-signals`** 等三指令。 |
| 10 | **之後** | 排程：`python main.py --schedule`；Telegram 指令 Bot：`python main.py --bot`（或 `python telegram_bot_runner.py`）。 |

**設定與程式欄位**必須對齊 **`config.Config`** 與 **`core/settings.load_config()`**；若在 `Config` 新增欄位卻未在 `load_config()` 載入，執行時會出現 `TypeError: Config.__init__() missing ... arguments`。

更細的模組與資料流見 **[專案技術.md](./專案技術.md)**。

---

## 快速開始（日常指令）

1. 啟用 venv 後：**`python main.py --once`**（單次完整流程）  
2. **`python main.py --schedule`**（每日排程，阻塞）  
3. **`python main.py --bot`**（Telegram 指令 Bot，阻塞）  

---

## 目錄

- [第一次使用（建議順序）](#第一次使用建議順序)
- [快速開始（日常指令）](#快速開始日常指令)
- [專案願景](#專案願景)
- [系統核心架構（五層模型）](#系統核心架構五層模型)
- [標準運作工作流（SOP）](#標準運作工作流sop)
- [技術棧總覽](#技術棧總覽)
- [階段性開發里程碑](#階段性開發里程碑)
- [環境需求](#環境需求)
- [專案結構](#專案結構)
- [快速開始（環境與安裝步驟）](#快速開始環境與安裝步驟)
- [設定說明](#設定說明)
- [風險與應對策略](#風險與應對策略)
- [授權與貢獻](#授權與貢獻)

---

## 專案願景

| 面向 | 說明 |
|------|------|
| **量化** | 以 OHLC、成交量、均線、RSI、MACD、KD、K 線型態與籌碼等資料，經規則引擎加權計分。 |
| **質化** | 將達門檻之標的之新聞與產業脈絡送入本機 LLM，產出結構化 Markdown 分析。 |
| **整合** | Notion 作為儀表板與報告存檔；Telegram 作為即時觸發通道。 |

設計原則：**模組可抽換**（資料源、模型、爬蟲、通知管道皆可獨立演進）。

---

## 系統核心架構（五層模型）

```
┌─────────────────────────────────────────────────────────────────┐
│  ① 任務控制與排程層 (Task & Schedule)                            │
│     APScheduler / Cron — 收盤後、籌碼公布後等定時觸發              │
├─────────────────────────────────────────────────────────────────┤
│  ② 多源數據擷取層 (Data Acquisition)                             │
│     yfinance（報價）│ FinMind / Fugle（籌碼）│ 新聞爬蟲（BS4 等）   │
├─────────────────────────────────────────────────────────────────┤
│  ③ 量化處理與評分引擎 (Processing & Scoring)                       │
│     pandas / pandas_ta — 指標計算；config.yaml — 規則加權計分      │
├─────────────────────────────────────────────────────────────────┤
│  ④ AI 認知與語意分析層 (AI Cognitive)                            │
│     LangChain + Ollama — Prompt 聚合、長文截斷、降幻覺約束         │
├─────────────────────────────────────────────────────────────────┤
│  ⑤ 儲存視覺化與通訊層 (Persistence & Presentation)               │
│     notion-client（頁面／資料庫）│ python-telegram-bot（推播）      │
└─────────────────────────────────────────────────────────────────┘
```

### 各層重點

1. **任務控制與排程層**  
   - 例：台股 **14:30** 收盤後跑報價與指標；**16:00** 前後（視資料源）更新籌碼相關流程。  
   - 確保工作流可重試、可記錄（日誌），避免單次失敗導致全日停擺。

2. **多源數據擷取層**  
   - **市場報價**：`yfinance` 取得日線 OHLC、Volume。  
   - **籌碼**：FinMind 或富果（Fugle）API 取得外資買賣超、投信、大戶持股等（依 API 可用欄位為準）。  
   - **新聞／產業**：現階段以 `requests` + **BeautifulSoup** 針對公開財經頁面抓取標題與摘要（需遵守網站條款與 robots）。  
   - **未來擴充**：Openclaw / Crawl4AI 等 Agent 化爬取，處理反爬與深度文件（如法說會 PDF）。

3. **量化處理與評分引擎**  
   - **技術指標**：MA5／10／20／60／120、RSI、MACD、KD；自訂 **多方／空方缺口**、**爆量長紅／長黑** 等判斷。  
   - **動態評分**：由 **`config.yaml`** 載入權重與門檻（例如 RSI 區間加分、缺口加分、外資連買加分），輸出 **綜合潛力分數**。  
   - **節流策略**：分數未達門檻（規格建議例：**&lt; 60**）則不進入爬蟲與 LLM，以節省算力與 API 配額。

4. **AI 認知與語意分析層**  
   - 將「已由程式算好之數值」與「篩選後新聞文字」封裝進 **單一結構化 Prompt**（避免讓模型自行做數學）。  
   - 透過 **Ollama** 呼叫本機模型（規格以 **Gemma 26B 等級** 為目標；實際 Ollama 模型名稱請與本機 `ollama list` 一致）。  
   - **降幻覺**：System Prompt 明確要求——未出現在輸入資料中的資訊應標示「資訊不足」，禁止捏造數字與新聞來源。

5. **儲存視覺化與通訊層**  
   - **Notion**：從「股票追蹤庫」讀取 **Active** 標的；觸發時建立新頁面，寫入欄位與 Markdown 報告正文。  
   - **Telegram**：推送一行式摘要 + Notion 連結，達成「手機先看結論，桌面再看全文」。

---

## 標準運作工作流（SOP）

| 步驟 | 動作 |
|------|------|
| 1. 讀取目標 | 排程啟動 → Notion API 讀取標記為 **Active** 的股票代碼。 |
| 2. 抓取量化 | 平行請求報價與籌碼（視實作與 API 限制調整併發與延遲）。 |
| 3. 計算指標與分數 | `pandas`／`pandas_ta` 計算指標；評分引擎加總。 |
| 4. 門檻判斷 | 總分 **&lt; 60**（可設定）→ 該檔 **終止後續流程**。 |
| 5. 抓取質化 | 達門檻 → 新聞／產業爬蟲（失敗時降級為僅量化分析）。 |
| 6. AI 聚合 | 組裝 Prompt → **Ollama** 產出 Markdown 報告。 |
| 7. 寫入存檔 | Notion 建立頁面、寫入欄位與內文。 |
| 8. 發送警報 | Telegram 推送摘要與 Notion 連結。 |

---

## 技術棧總覽

| 類別 | 技術 |
|------|------|
| 語言 | Python 3.10+（建議） |
| 資料與科學運算 | `pandas`、`pandas_ta`（或專案內自寫指標） |
| 報價 | `yfinance` |
| 籌碼 | FinMind SDK／HTTP API；或 Fugle API（擇一或並存） |
| 爬蟲 | `requests`、`beautifulsoup4` |
| 本機 LLM | `ollama`（Python 套件）或 LangChain Ollama 整合 |
| 設定 | `PyYAML`（`config.yaml`） |
| Notion | `notion-client` |
| Telegram | `python-telegram-bot` |
| 排程 | `APScheduler` |
| 可選資料庫 | MySQL + SQLAlchemy（例：全市场名單／快取，見倉庫內實驗腳本） |

---

## 階段性開發里程碑

### Phase 1：基礎數據建設（Data & Indicator Foundation）

- 封裝 **`StockFetcher`**：穩定取得 `yfinance`、FinMind 等資料。  
- 封裝 **`IndicatorCalculator`**：導入 `pandas_ta`，並實作缺口、爆量等自訂特徵。  
- **產出**：輸入代號，於終端機輸出完整數值與指標表。

### Phase 2：決策大腦（Scoring & Local LLM）

- **`config.yaml`** 與 **`ScoreEngine`**。  
- **`NewsScraper`** 基礎版。  
- 以 **`ollama`／LangChain** 呼叫本機模型，固定輸出 **Markdown** 格式。  
- **產出**：終端機可產出一篇專業語氣的分析報告（仍須人工檢視幻覺與時效）。

### Phase 3：Notion 知識庫整合

- Notion Database 設計（Formula、Select、Number 等）。  
- **`NotionManager`**：`Read` 監控清單、`Update` 當日價格、`Create` 觸發報告。  
- **產出**：分析結果自動排版寫入 Notion。

### Phase 4：全自動化與 Telegram

- **`python-telegram-bot`** 雙向或單向通知。  
- **APScheduler** 每日例行。  
- **`logging`** 全鏈路日誌（API 失敗、重試、爬蟲例外）。  
- **產出**：**MVP** — 無人值守每日推送。

### Phase 5：前瞻擴展（Agent & RAG）

- 以 Agent 化爬蟲取代部分靜態規則爬蟲。  
- **ChromaDB**（或其他向量庫）+ RAG，讓分析可引用歷史語料與團隊累積的財經筆記。

---

## 環境需求

### 軟體

- Python 3.10 或以上  
- [Ollama](https://ollama.com/) 已安裝並可本機執行（模型需自行拉取，例如專案實驗腳本可能使用 `gemma4:26b` 等名稱，**請以實際環境為準**）  
- Notion Integration（Phase 3 起）  
- Telegram Bot Token（Phase 4 起）

### 硬體（本機 LLM）

- **Gemma 級 26B** 量化模型：建議 **≥ 24GB VRAM** 的獨顯，或 **32GB～64GB** 系統記憶體（CPU／Apple Silicon 情境視量化與推理框架而定）。  
- 實際資源消耗依模型檔、量化位元數與上下文長度而變動，請以本機壓測為準。

---

## 專案結構

實際目錄以 **`layer/`**（**`l1_data`** 行情與快取、**`l2_intel`** 籌碼／基本面／新聞／大盤、**`signals_stock_layer`** 單券評分、**`scan_stock_layer`** 全市場掃描與因子、**`l4_history`** 回填與 IC、**`l5_runtime`** 排程與輸出）、**`core/`**（pipeline、`ai_stack`、設定）、**`integration/`**（Notion、Telegram）為主。代號對照表為 **`data/tw_stock_names.json`**／可選 **`data/tw_stock_map.json`**（由 `scripts/build_tw_stock_map.py` 產生）。細節見 **[專案技術.md](./專案技術.md)**。

---

## 快速開始（環境與安裝步驟）

### 1. 建立並啟用虛擬環境

**Windows（PowerShell）**

```powershell
cd d:\GitHub\stockMonitor
python -m venv venv
.\venv\Scripts\Activate.ps1
```

**Linux / macOS**

```bash
cd /path/to/stockMonitor
python3 -m venv venv
source venv/bin/activate
```

### 2. 安裝相依套件

```bash
pip install -r requirements.txt
```

主要套件包含：`yfinance`、`pandas`、`ollama`、`APScheduler`、`python-dotenv`、`notion-client`、`PyMySQL` 等（以 `requirements.txt` 為準）。

### 3. 設定環境變數

複製 **`.env.example`** 為 **`.env`**，依 [第一次使用](#第一次使用建議順序) 填寫 **Ollama** 與選用之 **Telegram／Notion／MySQL**。

### 4. 執行主程式

```bash
python main.py --once
```

其他常用參數：`--schedule`、`--bot`、`--backfill-returns`、`--backfill-signals`、`--run-ic-calibration`（後三者需 MySQL 與既有資料，見 `main.py --help`）。

---

## 設定說明

**實際專案以根目錄 `.env`（範例：`.env.example`）與 `config.Config` / `core/settings.py` 為準**，請勿依賴下方舊版規劃中的 `config.yaml` 敘述。完整鍵名、資料流與模組對照見 **[專案技術.md](./專案技術.md)**。

| 項目 | 說明 |
|------|------|
| **`.env`** | 評分門檻、兩階段掃描參數、`AI_MAX_PER_RUN`、Ollama、Telegram、Notion、清單等。 |
| **金鑰** | 勿提交 `.env`；以環境變數注入敏感資訊。 |
| **Ollama 模型** | 與本機 `ollama list` 名稱一致。 |

---

## 風險與應對策略

| 風險 | 說明與對策 |
|------|------------|
| **API 頻率限制** | 對 `yfinance`、Notion、第三方 API 實作 **exponential backoff**、**隨機延遲（1～3 秒）**、與單位時間請求上限。 |
| **網頁改版導致爬蟲失效** | 爬蟲層 **try/except**、**timeout**；新聞缺失時 **降級為僅量化 + LLM 免新聞模式**，主流程不崩潰。 |
| **模型幻覺** | 數值僅來自 Python；Prompt 要求未提供則答「資訊不足」；重要結論仍應人工覆核。 |
| **法規與倫理** | 遵守個人資料與證券相關法規；本專案定位為 **輔助工具**，非自動下單系統。 |

---

## 授權與貢獻

授權條款於專案根目錄補上 `LICENSE` 後生效。貢獻前請先開 Issue 討論大範圍架構變更；提交時請保持模組邊界清晰、設定與金鑰不進庫。

---

**最後再次提醒**：任何 AI 分析皆可能過時或誤判，請勿單憑本系統輸出作為唯一投資依據。

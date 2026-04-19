# Stock Monitor 架構升級藍圖（2.0）

本文件整理 **2.0 願景**：雙資料庫快取、資料源擴充、**可選**雙 LLM、因子／IC 與**每檔**動態權重。  
**現行 1.x 實作**仍以 `專案技術.md` 與程式碼為準；此處為演進路線，非已完成功能清單。

---

## 第一板塊：系統架構與快取策略（效能與成本）

### 目標

- 支撐全市場約 **1700 檔**級掃描，降低重複請求、避免 API 封鎖。
- 區分 **盤中（分鐘級）** 與 **盤後（收盤價）** 的快取語意。

### SQLite（本地快取層 Local Cache）

- **角色**：攔截絕大多數重複讀取，秒級回應。
- **時間粒度**：快取鍵／時間戳需精確到 **分鐘**（盤中即時 vs 盤後收盤）。

**建議資料表（草案）**

| 表名 | 用途 | 主要欄位（概念） |
|------|------|------------------|
| `ohlcv_cache` | K 線／量能 | `ticker`, `datetime`, `open`, `high`, `low`, `close`, `volume` |
| `fundamental_cache` | 基本面快照 | `ticker`, `date`, `pe`, `eps_ttm`, `roe`, `rev_yoy`, `data_json` |
| `news_cache` | 新聞去重與重用 | `ticker`, `fetched_at`, `title`, `source`, `sentiment` |

**與現況對照**：目前 `layer/mysql_quote_store.py` 為 **MySQL 日線**；2.0 可將「高頻讀寫、單機快取」放 SQLite，MySQL 專注歷史與批次分析。

### MySQL（歷史回溯層 History DB）

- **角色**：每次掃描結果、觸發信號、**未來用於校準因子與報酬**。
- **核心表 `scan_history`（草案）**

| 欄位 | 說明 |
|------|------|
| `scan_date` | 掃描日（或時間戳） |
| `ticker` | 標的 |
| `score` | 當下綜合分 |
| `signals` | JSON（信號列表） |
| `price` / 當日收盤參考 | 記錄點位 |
| `price_5d`, `price_20d` | **預留**：事後回填 |
| `return_5d` 等 | **預留**：排程於 T+5、T+20 補真實報酬 |

**機制**：以 `python main.py --backfill-returns` 依 yfinance 補 **T+5／T+20 交易日** 之價格與報酬率（`layer/scan_history_backfill.py`），供 **IC／勝率** 分析。

---

## 第二板塊：高價值資料源地圖（Data Sourcing）

| 來源 | 用途 | 2.0 策略摘要 |
|------|------|----------------|
| **FinMind** | 月營收、財報 API | `TaiwanStockMonthRevenue`：若 **近 3 個月營收 YoY 皆 > 10%**，給高權重（PE 為落後指標，營收動能優先） |
| **TWSE OpenAPI** | 籌碼 | 融資融券餘額、三大法人買賣超 → **籌碼集中度**因子（已部分使用 BWIBBU；可擴充） |
| **Google News RSS** | 即時新聞 | 免費標題流，進 NLP 前處理 |
| **MOPS** | 重大訊息 | 法說、獲利預警等（需遵守網站條款與爬蟲節流） |

**與現況對照**：`layer/fundamental_layer.py` 已整合 **TWSE 本益比**；`FinMind` 在設定中可選；`layer/news_layer.py` 可擴 RSS／MOPS。

---

## 第三板塊：NLP／LLM（單模型為預設，雙模型為可選）

### 單一模型（建議預設）

- **做法**：新聞標題／摘要與量化因子**一併**交給同一個模型閱讀，直接產出結論與報告（與現行 `ai_layer` 流程一致，只是 prompt 結構化）。
- **模型建議**：`qwen2.5:14b` 等 **14B 級**在速度、中文與長度之間較平衡；若硬體允許再用更大模型。
- **前置小模型並非必要**：只有在「新聞量極大、需先過濾再送大模型」或「成本／延遲要再切一刀」時，才值得加一層小模型；否則多一次 HTTP、多一套維護，效益不一定划算。

### 雙模型（可選）

| 角色 | 範例 | 時機 |
|------|------|------|
| 小模型 | `llama3.2:3b`、`qwen2.5:7b` | 僅標題快速三分類或粗分數，減少送入大模型的則數 |
| 大模型 | Gemma 26B、`qwen2.5:14b` | 深度報告、整合數值與新聞 |

**與現況對照**：維持擴充 `layer/ai_layer.py` 即可，**不必**為此新增獨立 `nlp_layer/` 資料夾（見下文「目錄原則」）。

---

## 第四板塊：從規則加分到因子與 IC（Quant Evolution）

### 因子化（Factorization）

- 技術、基本面皆改為 **數值因子**：例如 `Mom_5D`、`RSI_Rev`、`Rev_YoY`。
- 與現況「`if` 單點加分」並存期：可逐步把 `processing_layer` 訊號對應到因子欄位。

### 歷史回測與 IC

- 依 `scan_history` 累積資料後，用 SQL／Python 做：
  - 「過去一個月某**因子或信號組合**，**5 日後平均報酬、勝率**」

### 動態權重：全體 IC + **每檔／每型態**細調

- **全體層級**：若某因子在樣本內 IC 低或勝率 &lt; 50%，可下調該因子**全域**基準權重（需樣本外驗證，防過擬合）。
- **每檔／每 regime（重點）**：不同標的適用的技術錨點不同（例如有的看 **MA5**、有的看 **MA20**、權值股看月線）。權重應以 **`ticker`（或 ticker×產業×波動分箱）** 為粒度調整，而不是全市場同一組係數。
- **實作方向（草案）**：`weight_profile_id` 或直接在 `scan_history`／設定表中存「該檔目前採用的因子權重向量版本」；由回測腳本定期更新「檔別／分群」權重，而非只改一組全域數字。

### 與現況對照

- 權重目前多在 `Config` + `processing_layer`；2.0 可先抽 **因子註冊表**與**每檔或分群權重**（MySQL 或 JSON），再漸進取代寫死 `if`。

---

## 建議 2.0 程式骨架（對照筆記偽代碼）

概念流程（非現成可執行檔）：

1. `get_ohlcv(ticker)` → 經 **SQLite 快取**（落地時可併入現有 `data_layer` 邏輯）  
2. `get_finmind_revenue(ticker)` → 月營收 YoY 判斷  
3. `fetch_news(ticker)` → RSS／快取  
4. 因子計算（**每檔或分群權重**）→ **單一 LLM** 讀新聞＋數值 → 加權總分（可選再加小模型前濾）  
5. **寫入 MySQL** `scan_history`  
6. 門檻達標 → 長文報告（Notion／TG）

**目錄原則（避免資料夾膨脹）**

- **優先**在現有 `layer/`、`core/` 內新增模組或函式（例如 `layer/sqlite_cache.py`、`layer/factor_weights.py`），**不要**一次開 `cache_manager/`、`nlp_layer/`、`factor/` 多層 package，除非程式規模真的需要。
- 歷史庫與排程可放在 `layer/history_store.py` + `layer/schedule_layer.py` 延伸，或單一 `core/history.py`。

**與現有目錄對應**

| 2.0 概念 | 現有模組 |
|----------|----------|
| OHLCV 快取 | `layer/data_layer.py`、`mysql_quote_store` |
| 基本面 | `layer/fundamental_layer.py` |
| 新聞 | `layer/news_layer.py` |
| 掃描 | `layer/two_stage_scan.py` |
| AI | `layer/ai_layer.py` |
| 設定 | `config.py`、`core/settings.py` |

---

## 遷移里程碑（建議）

1. **Phase A（已落地）**：`output/quote_cache.sqlite` 日線表 + `fetch_quote` 順序 SQLite→MySQL→yfinance；`scan_history` 表寫入兩階段掃描精篩結果（見 `SQLITE_*`、`SCAN_HISTORY_ENABLED`）。  
2. **Phase B**：`scan_history` 表 + T+5 回填排程骨架。  
3. **Phase C**：FinMind 月營收因子 + 權重設定化。  
4. **Phase D**：LLM 流程可選「僅單模型」或「小模型前濾 + 大模型」；設定開關。  
5. **Phase E**：因子註冊表 + 離線 IC；**每檔／分群權重**實驗與報表（自動降權需防過擬合）。

---

## 免責聲明

本藍圖為架構與研究路線；實作需配合法遵、API 條款、與實際回測驗證，不構成投資建議。

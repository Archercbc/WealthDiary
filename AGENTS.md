# StockMonitor Agent Instructions

## 設計思路

- 本專案目前以 `v1.5 Simple Radar` 為主線：先穩定、快速、可解釋，再考慮 AI。
- 預設不啟用 AI：`AI_ENABLED=false`。
- 預設啟用簡化模式：`USE_SIMPLE_MODE=true`。
- 掃描邏輯順序固定為：大盤環境、美股科技環境、個股均線、成交量、籌碼。
- 若要新增功能，優先保持現有分層：
  - `core/`：流程 orchestration
  - `layer/`：資料、掃描、評分、市場狀態
  - `integration/`：Telegram、Notion 等外部整合
  - `scripts/`：人工驗證、資料維護、一次性工具

## 實作規範

- 所有程式碼必須可以直接執行，不留下半成品或偽程式碼。
- 優先使用標準函式庫與專案既有依賴，不為簡單功能新增重依賴。
- 不在掃描主流程中呼叫 Ollama 或 LLM，除非使用者明確要求恢復 AI。
- 不把 token、chat id、Notion secret、資料庫密碼印到 terminal 或推播內容。
- 任何 Telegram 實測必須只回報成功或失敗，不回顯密鑰。
- 對外部 API 必須有 timeout、try/except 與降級策略。

## Simple Radar 規則

- 大盤分數 20 分：
  - 台股 proxy 站上 MA20：+8
  - 台股 proxy 站上 MA60：+8
  - 成交量正常或放大：+4
- 美股分數 20 分：
  - NASDAQ proxy 站上 MA20：+7
  - SOX proxy 站上 MA20：+7
  - NVDA / TSM ADR 沒有大跌：+6
- 個股均線分數 30 分：
  - 收盤 > MA5：+5
  - 收盤 > MA10：+5
  - 收盤 > MA20：+8
  - 收盤 > MA60：+8
  - MA5 > MA20：+4
- 成交量分數 15 分：
  - 量比 > 1.5：+15
  - 量比 1.2 到 1.5：+10
  - 量比 1.0 到 1.2：+5
- 籌碼分數 15 分：
  - 外資買超：+5
  - 投信買超：+7
  - 三大法人合計買超：+3

## 驗證流程

- 修改後至少執行：
  - `python -m compileall config.py core layer integration main.py`
  - `python scripts/verify_simple_radar.py --limit 10`
- 若本機 `venv` 失效，可使用可用的 Python，並確認依賴路徑正確。
- 若要驗證 Telegram：
  - `python scripts/verify_simple_radar.py --limit 5 --send-telegram-test`
  - 只確認推播是否送達，不在回覆中揭露任何 token。

## 風險與改進建議

- 台股大盤目前可用 `0050` 作為穩定 proxy；若有可靠 TAIEX 資料源，應改成真正加權指數。
- 美股資料抓不到時應降級成中性，不應讓掃描失敗。
- 籌碼資料在部分上櫃股票可能缺漏，缺漏時不得阻斷掃描，只給 0 分。
- AI 版若恢復，應作為掃描後的人工輔助說明，不應成為每日掃描的速度瓶頸。

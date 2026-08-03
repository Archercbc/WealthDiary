# 股票日記 Web App

從 Notion「股票日記」遷移的 Next.js + Supabase Postgres 資產管理 MVP。

## 啟動

```bash
cd web
npm install
cp .env.example .env
# 編輯 .env，填入 Supabase DATABASE_URL
npm run dev
```

瀏覽 http://localhost:3000

## 資料庫初始化

1. 在 [Supabase](https://supabase.com) 建立專案
2. SQL Editor 依序執行：
   - `sql/schema.sql`
   - `sql/seed.sql`（選用，驗證計算邏輯）

## 環境變數

| 變數 | 說明 |
|---|---|
| `DATABASE_URL` | Supabase Postgres 連線字串（Settings → Database → URI） |

## 已完成頁面

- `/` Dashboard（總資產、持股、最新交易）
- `/accounts` 帳戶 CRUD
- `/securities` 股票主檔
- `/trades` 交易紀錄
- `/cash-flows` 資金流
- `/holdings` 持股（移動平均成本）
- `/monthly` 月度快照

## 部署 Vercel

1. 將 `web/` 設為 Root Directory，或整 repo 部署並指定 `web`
2. 環境變數加入 `DATABASE_URL`（建議用 Supabase Transaction pooler URI）
3. `npm run build` 通過後即完成

## 尚未完成

- 登入 / Auth / RLS
- 圖表（Recharts 等）
- CSV / PDF 匯入
- Notion 遷移腳本
- 股價 API 自動更新
- 投資計畫 `/plans`

## 第一個驗收流程

1. 新增帳戶（初始現金 100,000）
2. 新增股票 2330，現價 950
3. 新增買入：10 股 @ 900
4. Dashboard 應顯示：
   - 總現金 ≈ 91,000（100,000 - 9,000）
   - 股票市值 ≈ 9,500（10 × 950）
   - 總資產 ≈ 100,500

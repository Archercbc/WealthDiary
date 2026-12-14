-- 修正帳戶期初現金（Notion 匯入時多數為空，導致總現金為負）
-- 數值依 2026-05 月度快照 + 後續交易/資金流回溯計算
-- 執行：npm run db:patch-cash

update accounts set
  initial_cash = 119943.5,
  note = '期初已調整，使目前現金餘額為 0'
where id = '10000000-0000-4000-8000-000000000001';

update accounts set
  initial_cash = 158893,
  note = '期初已調整，使目前現金餘額對齊實際 26929'
where id = '10000000-0000-4000-8000-000000000002';

update accounts set
  initial_cash = 28954,
  note = '期初餘額依資金流與交易回溯補登'
where id = '10000000-0000-4000-8000-000000000004';

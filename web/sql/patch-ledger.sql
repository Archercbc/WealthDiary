-- 日常記帳模組（可重跑）

-- 1. 擴充現有 accounts：同一個帳戶可同時用於股票與記帳
alter table accounts add column if not exists pay_kind text
  check (pay_kind in ('cash', 'credit_card', 'bank', 'e_wallet'));
alter table accounts add column if not exists is_default_payment boolean not null default false;
alter table accounts add column if not exists statement_day smallint check (statement_day between 1 and 31);
alter table accounts add column if not exists due_day smallint check (due_day between 1 and 31);
-- 既有帳戶都是股票帳戶，故 use_for_stock 預設 true；記帳用途需手動開啟
alter table accounts add column if not exists use_for_stock boolean not null default true;
alter table accounts add column if not exists use_for_ledger boolean not null default false;

-- 預設付款方式全系統只能有一個
create unique index if not exists uq_accounts_default_payment
  on accounts ((true)) where is_default_payment;

-- 2. 每月固定扣款規則（Phase 2 才實作邏輯，先建表供 transactions 參照）
create table if not exists ledger_recurring_rules (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  amount numeric(18, 2) not null check (amount > 0),
  direction text not null default 'expense' check (direction in ('expense', 'income')),
  category text not null default '固定支出',
  account_id uuid references accounts(id),
  frequency text not null default 'monthly' check (frequency in ('monthly')),
  day_of_month smallint not null check (day_of_month between 1 and 31),
  is_active boolean not null default true,
  -- 已產生紀錄的最後月份（存當月 1 號），避免重複入帳
  last_generated_period date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. 日常收支交易
create table if not exists ledger_transactions (
  id uuid primary key default gen_random_uuid(),
  title text,                                   -- 項目，如「便當」
  amount numeric(18, 2) not null check (amount > 0),
  direction text not null default 'expense' check (direction in ('expense', 'income', 'transfer')),
  transaction_date date not null default current_date,
  category text not null default '其他',
  account_id uuid references accounts(id),      -- 付款／轉出帳戶
  to_account_id uuid references accounts(id),   -- 僅 transfer 使用（如銀行儲值悠遊卡）
  memo text,
  tags text[] not null default '{}',
  recurring_rule_id uuid references ledger_recurring_rules(id) on delete set null,
  recurring_period date,                        -- 由週期規則產生時的所屬月份
  is_reconciled boolean not null default false,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (direction <> 'transfer' or to_account_id is not null),
  -- 同一規則同一個月只能入帳一次（資料庫層級的防重複）
  unique (recurring_rule_id, recurring_period)
);

create index if not exists idx_ledger_tx_date on ledger_transactions (transaction_date desc, created_at desc);
create index if not exists idx_ledger_tx_account on ledger_transactions (account_id, transaction_date desc);
create index if not exists idx_ledger_tx_tags on ledger_transactions using gin (tags);

-- 4. 常用快速模板
create table if not exists ledger_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  amount numeric(18, 2) check (amount > 0),
  direction text not null default 'expense' check (direction in ('expense', 'income')),
  category text not null default '其他',
  account_id uuid references accounts(id) on delete set null, -- null = 使用預設付款方式
  use_count integer not null default 0,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- 5. 記帳設定（key-value，目前只有每月預算）
create table if not exists ledger_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

insert into ledger_settings (key, value)
values ('monthly_budget', '0')
on conflict (key) do nothing;

-- 預設模板（未綁帳戶 = 走預設付款方式）
insert into ledger_templates (id, name, amount, category, sort_order)
values
  ('a0000000-0000-4000-8000-000000000001', '早餐', 60, '餐飲', 1),
  ('a0000000-0000-4000-8000-000000000002', '午餐', 110, '餐飲', 2),
  ('a0000000-0000-4000-8000-000000000003', '咖啡', 55, '餐飲', 3),
  ('a0000000-0000-4000-8000-000000000004', '捷運', 30, '交通', 4)
on conflict (id) do nothing;

-- 6. 生活收支對帳戶餘額的影響（供現金帳戶頁合併計算）
--    信用卡由家人繳費，不影響任何帳戶
--    is_external = true：錢真的離開／進入你的帳戶，績效計算視為提領／入金，
--    因此生活花費不會被算成股票虧損；轉帳（如 A 帳戶領現金到錢包）為 false
create or replace view ledger_cash_effects as
select
  t.account_id,
  t.transaction_date as effect_date,
  case when t.direction = 'income' then t.amount else -t.amount end as net,
  t.direction <> 'transfer' as is_external
from ledger_transactions t
join accounts a on a.id = t.account_id
where coalesce(a.pay_kind, '') <> 'credit_card'
union all
-- 轉帳的轉入端（如：錢包 +500）
select
  t.to_account_id,
  t.transaction_date,
  t.amount,
  false
from ledger_transactions t
join accounts a on a.id = t.to_account_id
where t.direction = 'transfer' and coalesce(a.pay_kind, '') <> 'credit_card';

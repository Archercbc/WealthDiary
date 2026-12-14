-- WealthDiary Web App schema (Supabase / Postgres)
-- 依遷移計畫 4.2 節，月份用 DATE 不用 select

create extension if not exists "pgcrypto";

create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  institution text,
  account_type text not null,
  currency text not null default 'TWD',
  status text not null default 'active',
  opened_at date,
  initial_cash numeric(18, 2) not null default 0,
  note text,
  notion_page_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists securities (
  id uuid primary key default gen_random_uuid(),
  symbol text not null,
  name text,
  security_type text not null,
  industry text,
  strategy text,
  note text,
  notion_page_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(symbol)
);

create table if not exists security_tags (
  security_id uuid not null references securities(id) on delete cascade,
  tag text not null,
  primary key (security_id, tag)
);

create table if not exists security_prices (
  id uuid primary key default gen_random_uuid(),
  security_id uuid not null references securities(id) on delete cascade,
  price_date date not null,
  price numeric(18, 4) not null,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  unique(security_id, price_date, source)
);

create table if not exists investment_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  start_date date,
  end_date date,
  budget_amount numeric(18, 2),
  target_market_value numeric(18, 2),
  target_shares numeric(18, 4),
  completed_at date,
  is_archived boolean not null default false,
  note text,
  notion_page_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists plan_securities (
  plan_id uuid not null references investment_plans(id) on delete cascade,
  security_id uuid not null references securities(id) on delete cascade,
  primary key (plan_id, security_id)
);

create table if not exists trades (
  id uuid primary key default gen_random_uuid(),
  title text,
  trade_date date not null,
  side text not null check (side in ('buy', 'sell')),
  account_id uuid not null references accounts(id),
  security_id uuid not null references securities(id),
  plan_id uuid references investment_plans(id),
  quantity numeric(18, 4) not null check (quantity > 0),
  price numeric(18, 4) not null check (price > 0),
  manual_fee numeric(18, 2),
  reason text,
  note text,
  source text not null default 'manual',
  notion_page_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists cash_flows (
  id uuid primary key default gen_random_uuid(),
  title text,
  flow_date date not null,
  flow_type text not null check (flow_type in ('transfer', 'deposit', 'withdrawal')),
  amount numeric(18, 2) not null check (amount >= 0),
  from_account_id uuid references accounts(id),
  to_account_id uuid references accounts(id),
  note text,
  source text not null default 'manual',
  notion_page_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists monthly_snapshots (
  id uuid primary key default gen_random_uuid(),
  month date not null unique,
  total_cash numeric(18, 2) not null default 0,
  total_equity_value numeric(18, 2) not null default 0,
  previous_total_assets numeric(18, 2),
  net_deposit numeric(18, 2) not null default 0,
  source text not null default 'computed',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists account_monthly_snapshots (
  id uuid primary key default gen_random_uuid(),
  month date not null,
  account_id uuid not null references accounts(id),
  cash_value numeric(18, 2) not null default 0,
  equity_value numeric(18, 2) not null default 0,
  unique(month, account_id)
);

create table if not exists quotes (
  id uuid primary key default gen_random_uuid(),
  content text not null,
  category text,
  sort_order integer,
  created_at timestamptz not null default now()
);

create table if not exists import_batches (
  id uuid primary key default gen_random_uuid(),
  source_type text not null,
  file_name text,
  password_used boolean not null default false,
  imported_at timestamptz not null default now(),
  status text not null default 'pending',
  error_message text
);

create table if not exists raw_transactions (
  id uuid primary key default gen_random_uuid(),
  import_batch_id uuid references import_batches(id) on delete cascade,
  occurred_at timestamptz,
  raw_description text,
  amount numeric(18, 2),
  direction text,
  balance numeric(18, 2),
  counterparty_account text,
  inferred_category text,
  matched_trade_id uuid references trades(id),
  matched_cash_flow_id uuid references cash_flows(id),
  created_at timestamptz not null default now()
);

-- 交易金額計算 view（MVP 證交稅 0.3%）
create or replace view trade_amounts as
select
  t.*,
  (t.quantity * t.price) as gross_amount,
  coalesce(t.manual_fee, 0) as fee,
  case
    when t.side = 'sell' then (t.quantity * t.price) * 0.003
    else 0
  end as tax,
  case
    when t.side = 'buy' then -((t.quantity * t.price) + coalesce(t.manual_fee, 0))
    when t.side = 'sell' then (t.quantity * t.price) - coalesce(t.manual_fee, 0) - ((t.quantity * t.price) * 0.003)
  end as cash_impact,
  date_trunc('month', t.trade_date)::date as month
from trades t;

create or replace view latest_security_prices as
select distinct on (security_id)
  security_id,
  price_date,
  price,
  source
from security_prices
order by security_id, price_date desc;

-- 股利入帳（現金以 cash_flows deposit 連動）
create table if not exists dividends (
  id uuid primary key default gen_random_uuid(),
  security_id uuid not null references securities(id),
  account_id uuid not null references accounts(id),
  ex_date date,
  pay_date date not null,
  shares numeric(18, 4) not null check (shares > 0),
  per_share numeric(18, 6) not null check (per_share >= 0),
  amount numeric(18, 2) not null check (amount >= 0),
  cash_flow_id uuid references cash_flows(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_dividends_security on dividends (security_id, pay_date desc);

-- 監控規則與站內通知
create table if not exists alert_rules (
  id uuid primary key default gen_random_uuid(),
  rule_type text not null check (rule_type in ('ma_cross', 'price', 'dca', 'stale_price')),
  security_id uuid references securities(id) on delete cascade,
  params jsonb not null default '{}',
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists alert_events (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references alert_rules(id) on delete cascade,
  occurred_on date not null,
  triggered_symbol text not null default '*',
  title text not null,
  message text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (rule_id, occurred_on, triggered_symbol)
);

create index if not exists idx_alert_events_unread on alert_events (created_at desc) where read_at is null;


-- P1-7 / P2 / P3 增量（可重跑）
alter table securities add column if not exists industry text;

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

-- 手動產業分類（依現有標的）
update securities set industry = '半導體' where symbol in ('2330', '2338', '2303') and industry is null;
update securities set industry = '記憶體' where symbol in ('2344', '2337') and industry is null;
update securities set industry = '伺服器' where symbol = '2382' and industry is null;
update securities set industry = '載板' where symbol in ('3189', '3037') and industry is null;
update securities set industry = '通訊' where symbol = '6285' and industry is null;
update securities set industry = '材料' where symbol = '1815' and industry is null;
update securities set industry = '電子零件' where symbol = '3042' and industry is null;
update securities set industry = '高息ETF' where symbol in ('00919', '00878', '00713') and industry is null;
update securities set industry = '市值ETF' where symbol = '0050' and industry is null;

-- 預設監控：資料過期 3 天、全體持股跌破 MA5
insert into alert_rules (id, rule_type, security_id, params, enabled)
values
  ('90000000-0000-4000-8000-000000000001', 'stale_price', null, '{"days": 3}', true),
  ('90000000-0000-4000-8000-000000000002', 'ma_cross', null, '{"period": 5, "direction": "below"}', true)
on conflict (id) do nothing;

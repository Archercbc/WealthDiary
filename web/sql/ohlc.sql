-- 個股日 K 線資料（OHLC）
-- 來源：TWSE STOCK_DAY（上市）/ TPEx tradingStock（上櫃）
-- 與 security_prices 分開：security_prices 只存收盤價供快速計算持股市值，
-- 此表存完整開高低收供 K 線圖使用。

create table if not exists security_ohlc (
  id uuid primary key default gen_random_uuid(),
  security_id uuid not null references securities(id) on delete cascade,
  trade_date date not null,
  open numeric(18, 4) not null,
  high numeric(18, 4) not null,
  low numeric(18, 4) not null,
  close numeric(18, 4) not null,
  volume bigint,
  source text not null default 'twse',
  created_at timestamptz not null default now(),
  unique (security_id, trade_date)
);

create index if not exists idx_security_ohlc_lookup
  on security_ohlc (security_id, trade_date desc);

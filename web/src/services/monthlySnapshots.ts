import { getDb } from "@/lib/db";
import { formatIsoDate, monthStart } from "@/lib/dates";
import { toNumber } from "@/lib/money";

export type MonthlySnapshotRow = {
  month: string;
  total_cash: number;
  total_equity_value: number;
  previous_total_assets: number | null;
  net_deposit: number;
  source: string;
};

/** 取得某月最後一天 YYYY-MM-DD（該月最後一日） */
function monthEnd(monthStartIso: string): string {
  const d = new Date(`${monthStartIso}T00:00:00Z`);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const last = new Date(Date.UTC(y, m + 1, 0));
  return formatIsoDate(last);
}

/** 若為當月，截止日用今天；否則用月末 */
function asOfDate(monthStartIso: string): string {
  const today = new Date().toISOString().slice(0, 10);
  const end = monthEnd(monthStartIso);
  return today < end ? today : end;
}

/** 截至 asOf 我的總現金（期初 + 資金流 + 交易現金影響 + 生活記帳 − 共用人份額） */
export async function computeCashAsOf(asOf: string): Promise<number> {
  const sql = getDb();

  const [row] = await sql<{ cash: string }[]>`
    with account_base as (
      select id, initial_cash from accounts
    ),
    flow_net as (
      select coalesce(sum(net), 0) as net from (
        select amount as net from cash_flows
        where flow_type in ('deposit', 'transfer') and to_account_id is not null and flow_date <= ${asOf}
        union all
        select -amount as net from cash_flows
        where flow_type in ('withdrawal', 'transfer') and from_account_id is not null and flow_date <= ${asOf}
      ) t
    ),
    trade_net as (
      select coalesce(sum(cash_impact), 0) as net
      from trade_amounts
      where trade_date <= ${asOf}
    ),
    -- 生活記帳：轉帳兩邊抵銷，信用卡花費不進總現金
    ledger_net as (
      select coalesce(sum(net), 0) as net
      from ledger_cash_effects
      where effect_date <= ${asOf}
    ),
    -- 共用帳戶裡共用人的錢不算我的資產
    shared_net as (
      select
        (select coalesce(sum(shared_initial), 0) from accounts)
        + (select coalesce(sum(net), 0) from shared_owner_effects where effect_date <= ${asOf}) as net
    )
    select (
      (select coalesce(sum(initial_cash), 0) from account_base)
      + (select net from flow_net)
      + (select net from trade_net)
      + (select net from ledger_net)
      - (select net from shared_net)
    )::text as cash
  `;

  return toNumber(row?.cash);
}

/**
 * 截至 asOf 的股票市值：
 * 用 trades 推持股，價格取 asOf 當日或之前最近收盤（security_ohlc 優先，否則 security_prices）。
 */
async function computeEquityAsOf(asOf: string): Promise<number> {
  const sql = getDb();

  const trades = await sql<
    { security_id: string; side: string; quantity: string; price: string; fee: string }[]
  >`
    select t.security_id, t.side, t.quantity, t.price, coalesce(t.manual_fee, 0) as fee
    from trades t
    where t.trade_date <= ${asOf}
    order by t.trade_date asc, t.created_at asc
  `;

  const qtyBySec = new Map<string, number>();
  for (const t of trades) {
    const q = toNumber(t.quantity);
    const prev = qtyBySec.get(t.security_id) ?? 0;
    if (t.side === "buy") qtyBySec.set(t.security_id, prev + q);
    else qtyBySec.set(t.security_id, prev - q);
  }

  const securityIds = [...qtyBySec.entries()].filter(([, q]) => q > 1e-6).map(([id]) => id);
  if (securityIds.length === 0) return 0;

  // 每檔取 asOf 當日或之前最近價格
  const prices = await sql<{ security_id: string; price: string }[]>`
    select distinct on (security_id) security_id, price
    from (
      select security_id, close as price, trade_date as d
      from security_ohlc
      where security_id = any(${securityIds}) and trade_date <= ${asOf}
      union all
      select security_id, price, price_date as d
      from security_prices
      where security_id = any(${securityIds}) and price_date <= ${asOf}
    ) p
    order by security_id, d desc
  `;

  const priceMap = new Map(prices.map((p) => [p.security_id, toNumber(p.price)]));
  let equity = 0;
  for (const id of securityIds) {
    equity += (qtyBySec.get(id) ?? 0) * (priceMap.get(id) ?? 0);
  }
  return equity;
}

/** 該月淨入金 = 入金 − 提領（轉帳不計）；生活支出／收入視為提領／入金 */
async function computeNetDeposit(monthStartIso: string): Promise<number> {
  const sql = getDb();
  const end = monthEnd(monthStartIso);
  const [row] = await sql<{ net: string }[]>`
    select coalesce(sum(net), 0)::text as net
    from (
      select
        case
          when flow_type = 'deposit' then amount
          when flow_type = 'withdrawal' then -amount
          else 0
        end as net
      from cash_flows
      where flow_date >= ${monthStartIso} and flow_date <= ${end}
      union all
      -- is_external：支出為負、收入為正，避免把生活花費算成投資虧損
      select net
      from ledger_cash_effects
      where is_external
        and effect_date >= ${monthStartIso}
        and effect_date <= ${end}
      union all
      -- 共用人（如媽媽）的錢不是我的入金：媽媽的入出金扣掉，媽媽轉給我的零用錢算我的入金
      select -net
      from shared_owner_effects
      where effect_date >= ${monthStartIso}
        and effect_date <= ${end}
    ) t
  `;
  return toNumber(row?.net);
}

async function getPreviousTotal(monthStartIso: string): Promise<number | null> {
  const sql = getDb();
  const d = new Date(`${monthStartIso}T00:00:00Z`);
  const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
  const prevMonth = formatIsoDate(prev);

  const [row] = await sql<{ total_cash: string; total_equity_value: string; source: string }[]>`
    select total_cash, total_equity_value, source
    from monthly_snapshots
    where month = ${prevMonth}
  `;
  if (!row) return null;
  if (row.source === "notion-incomplete") return null;
  return toNumber(row.total_cash) + toNumber(row.total_equity_value);
}

/** 計算並 upsert 單一月份快照 */
export async function upsertMonthlySnapshot(month: Date | string): Promise<MonthlySnapshotRow> {
  const sql = getDb();
  const monthIso = monthStart(month);
  const asOf = asOfDate(monthIso);

  const totalCash = await computeCashAsOf(asOf);
  const totalEquity = await computeEquityAsOf(asOf);
  const netDeposit = await computeNetDeposit(monthIso);
  const previousTotal = await getPreviousTotal(monthIso);

  const [row] = await sql<
    {
      month: Date;
      total_cash: string;
      total_equity_value: string;
      previous_total_assets: string | null;
      net_deposit: string;
      source: string;
    }[]
  >`
    insert into monthly_snapshots (
      month, total_cash, total_equity_value, previous_total_assets, net_deposit, source, updated_at
    ) values (
      ${monthIso}, ${totalCash}, ${totalEquity}, ${previousTotal}, ${netDeposit}, 'computed', now()
    )
    on conflict (month) do update set
      total_cash = excluded.total_cash,
      total_equity_value = excluded.total_equity_value,
      previous_total_assets = excluded.previous_total_assets,
      net_deposit = excluded.net_deposit,
      source = 'computed',
      updated_at = now()
    returning month, total_cash, total_equity_value, previous_total_assets, net_deposit, source
  `;

  return {
    month: formatIsoDate(row.month),
    total_cash: toNumber(row.total_cash),
    total_equity_value: toNumber(row.total_equity_value),
    previous_total_assets: row.previous_total_assets == null ? null : toNumber(row.previous_total_assets),
    net_deposit: toNumber(row.net_deposit),
    source: row.source,
  };
}

export type SyncMonthlyResult = {
  upserted: MonthlySnapshotRow[];
  months: string[];
};

/**
 * 自動補齊／更新月度快照：
 * 1. 所有 source=notion-incomplete 或現金+股票皆 0 的月份
 * 2. 當月
 * 3. 上一個月（確保月末結算）
 */
export async function syncMonthlySnapshots(): Promise<SyncMonthlyResult> {
  const sql = getDb();
  const today = new Date();
  const currentMonth = monthStart(today);
  const prev = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  const prevMonth = formatIsoDate(prev);

  const incomplete = await sql<{ month: Date }[]>`
    select month from monthly_snapshots
    where source = 'notion-incomplete'
       or (total_cash = 0 and total_equity_value = 0)
    order by month asc
  `;

  const targets = new Set<string>([
    ...incomplete.map((r) => formatIsoDate(r.month)),
    prevMonth,
    currentMonth,
  ]);

  const months = [...targets].sort();
  const upserted: MonthlySnapshotRow[] = [];

  for (const m of months) {
    upserted.push(await upsertMonthlySnapshot(m));
  }

  return { upserted, months };
}

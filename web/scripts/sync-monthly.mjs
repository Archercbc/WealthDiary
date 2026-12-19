/**
 * 立即同步月度快照（補 2026-06 等 incomplete）
 * 用法：node scripts/sync-monthly.mjs
 */
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import postgres from "postgres";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnv() {
  const env = {};
  for (const line of readFileSync(resolve(root, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    v = v.replace(/\\\$/g, "$");
    env[m[1].trim()] = v;
  }
  return env;
}

const env = loadEnv();
process.env.DATABASE_URL = env.DATABASE_URL;
process.env.NODE_TLS_REJECT_UNAUTHORIZED = env.NODE_TLS_REJECT_UNAUTHORIZED ?? "0";

// 動態 import 編譯後無法直接用 ts；改用 inline SQL 複用邏輯
const sql = postgres(env.DATABASE_URL, { ssl: "require", max: 1, prepare: false });

function monthEnd(monthStart) {
  const d = new Date(`${monthStart}T00:00:00Z`);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return last.toISOString().slice(0, 10);
}

function asOfDate(monthStart) {
  const today = new Date().toISOString().slice(0, 10);
  const end = monthEnd(monthStart);
  return today < end ? today : end;
}

async function upsertMonth(monthIso) {
  const asOf = asOfDate(monthIso);

  const [cashRow] = await sql`
    with flow_net as (
      select coalesce(sum(net), 0) as net from (
        select amount as net from cash_flows
        where flow_type in ('deposit', 'transfer') and to_account_id is not null and flow_date <= ${asOf}
        union all
        select -amount as net from cash_flows
        where flow_type in ('withdrawal', 'transfer') and from_account_id is not null and flow_date <= ${asOf}
      ) t
    ),
    trade_net as (
      select coalesce(sum(cash_impact), 0) as net from trade_amounts where trade_date <= ${asOf}
    ),
    -- 與 src/services/monthlySnapshots.ts 的 computeCashAsOf 一致：含生活記帳、扣掉共用人份額
    ledger_net as (
      select coalesce(sum(net), 0) as net from ledger_cash_effects where effect_date <= ${asOf}
    ),
    shared_net as (
      select (select coalesce(sum(shared_initial), 0) from accounts)
        + (select coalesce(sum(net), 0) from shared_owner_effects where effect_date <= ${asOf}) as net
    )
    select (
      (select coalesce(sum(initial_cash), 0) from accounts)
      + (select net from flow_net)
      + (select net from trade_net)
      + (select net from ledger_net)
      - (select net from shared_net)
    )::float8 as cash
  `;

  const trades = await sql`
    select security_id, side, quantity::float8 as quantity
    from trades where trade_date <= ${asOf}
    order by trade_date asc, created_at asc
  `;
  const qty = new Map();
  for (const t of trades) {
    const prev = qty.get(t.security_id) ?? 0;
    qty.set(t.security_id, t.side === "buy" ? prev + t.quantity : Math.max(0, prev - t.quantity));
  }
  const ids = [...qty.entries()].filter(([, q]) => q > 0).map(([id]) => id);

  let equity = 0;
  if (ids.length > 0) {
    const prices = await sql`
      select distinct on (security_id) security_id, price::float8 as price
      from (
        select security_id, close as price, trade_date as d from security_ohlc
        where security_id = any(${ids}) and trade_date <= ${asOf}
        union all
        select security_id, price, price_date as d from security_prices
        where security_id = any(${ids}) and price_date <= ${asOf}
      ) p
      order by security_id, d desc
    `;
    const pm = new Map(prices.map((p) => [p.security_id, p.price]));
    for (const id of ids) equity += (qty.get(id) ?? 0) * (pm.get(id) ?? 0);
  }

  const end = monthEnd(monthIso);
  // 與 computeNetDeposit 一致：生活收支算入出金，共用人的錢不算我的入金
  const [dep] = await sql`
    select coalesce(sum(net), 0)::float8 as net from (
      select case
        when flow_type = 'deposit' then amount
        when flow_type = 'withdrawal' then -amount
        else 0 end as net
      from cash_flows
      where flow_date >= ${monthIso} and flow_date <= ${end}
      union all
      select net from ledger_cash_effects
      where is_external and effect_date >= ${monthIso} and effect_date <= ${end}
      union all
      select -net from shared_owner_effects
      where effect_date >= ${monthIso} and effect_date <= ${end}
    ) t
  `;

  const d = new Date(`${monthIso}T00:00:00Z`);
  const prevMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const [prev] = await sql`
    select total_cash::float8 + total_equity_value::float8 as total, source
    from monthly_snapshots where month = ${prevMonth}
  `;
  const previousTotal =
    prev && prev.source !== "notion-incomplete" ? prev.total : null;

  await sql`
    insert into monthly_snapshots (month, total_cash, total_equity_value, previous_total_assets, net_deposit, source, updated_at)
    values (${monthIso}, ${cashRow.cash}, ${equity}, ${previousTotal}, ${dep.net}, 'computed', now())
    on conflict (month) do update set
      total_cash = excluded.total_cash,
      total_equity_value = excluded.total_equity_value,
      previous_total_assets = excluded.previous_total_assets,
      net_deposit = excluded.net_deposit,
      source = 'computed',
      updated_at = now()
  `;

  return {
    month: monthIso,
    asOf,
    total_cash: Math.round(cashRow.cash),
    total_equity: Math.round(equity),
    total: Math.round(cashRow.cash + equity),
    net_deposit: Math.round(dep.net),
  };
}

const incomplete = await sql`
  select to_char(month, 'YYYY-MM-DD') as month from monthly_snapshots
  where source = 'notion-incomplete' or (total_cash = 0 and total_equity_value = 0)
  order by month
`;
const today = new Date();
const current = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}-01`;
const prevD = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
const prev = prevD.toISOString().slice(0, 10);

const targets = new Set([...incomplete.map((r) => r.month), prev, current]);
const results = [];
for (const m of [...targets].sort()) {
  results.push(await upsertMonth(m));
}
console.log(JSON.stringify(results, null, 2));
await sql.end();

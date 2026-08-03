import postgres from "postgres";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
try {
  for (const line of readFileSync(resolve(root, ".env"), "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    if (!process.env[k]) process.env[k] = t.slice(eq + 1).trim();
  }
} catch {}

const sql = postgres(process.env.DATABASE_URL, { max: 1 });

const accounts = await sql`select id, name, initial_cash from accounts order by name`;
const flows = await sql`
  select account_id, sum(net) as net from (
    select to_account_id as account_id, amount as net
    from cash_flows where flow_type in ('deposit','transfer') and to_account_id is not null
    union all
    select from_account_id, -amount from cash_flows
    where flow_type in ('withdrawal','transfer') and from_account_id is not null
  ) t group by account_id`;
const trades = await sql`select account_id, sum(cash_impact) as net from trade_amounts group by account_id`;

const fmap = Object.fromEntries(flows.map((r) => [r.account_id, Number(r.net)]));
const tmap = Object.fromEntries(trades.map((r) => [r.account_id, Number(r.net)]));

let total = 0;
for (const a of accounts) {
  const bal = Number(a.initial_cash) + (fmap[a.id] ?? 0) + (tmap[a.id] ?? 0);
  total += bal;
  console.log(
    `${a.name}\tinit=${a.initial_cash}\tflows=${fmap[a.id] ?? 0}\ttrades=${Math.round(tmap[a.id] ?? 0)}\t=> ${Math.round(bal)}`
  );
}
console.log("TOTAL", Math.round(total));

const snap = await sql`select month, total_cash from monthly_snapshots order by month`;
console.log("snapshots", snap);

const afterMay = await sql`
  select coalesce(sum(cash_impact),0) as trades from trade_amounts where trade_date >= '2026-05-01'
`;
const flowsAfterMay = await sql`
  select coalesce(sum(
    case when to_account_id is not null then amount else 0 end
  ),0) - coalesce(sum(
    case when from_account_id is not null then amount else 0 end
  ),0) as net
  from cash_flows where flow_date >= '2026-05-01'
`;
console.log("after May trades", afterMay[0].trades, "flows", flowsAfterMay[0].net);
console.log("target total ~", Number(snap[2].total_cash) + Number(afterMay[0].trades) + Number(flowsAfterMay[0].net));
console.log("adjustment needed", Number(snap[2].total_cash) + Number(afterMay[0].trades) + Number(flowsAfterMay[0].net) - total);

await sql.end();

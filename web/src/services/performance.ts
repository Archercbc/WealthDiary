import { getDb } from "@/lib/db";
import { formatIsoDate } from "@/lib/dates";
import { toNumber } from "@/lib/money";
import { computeCashAsOf } from "@/services/monthlySnapshots";

/** 與持股計算相同：移動平均成本 */
export const COST_METHOD = "moving-average" as const;
/** 賣出證交稅 0.3% 計入已實現，與 trade_amounts.cash_impact 一致 */
export const SELL_TAX_RATE = 0.003;
/** 單一標的市值占比上限（偏離提醒預設） */
export const DEFAULT_MAX_SINGLE_WEIGHT = 0.25;

export type SecurityContribution = {
  security_id: string;
  symbol: string;
  name: string | null;
  security_type: string;
  industry: string | null;
  quantity: number;
  total_cost: number;
  market_value: number;
  realized_period: number;
  unrealized: number;
  period_pnl: number;
  weight: number;
};

export type AllocationSlice = {
  name: string;
  value: number;
};

export type WeightDeviation = {
  symbol: string;
  name: string | null;
  weight: number;
  limit: number;
};

export type PerformanceReport = {
  from: string;
  to: string;
  cost_method: typeof COST_METHOD;
  start_cash: number;
  start_equity: number;
  start_assets: number;
  end_cash: number;
  end_equity: number;
  end_assets: number;
  net_deposit: number;
  profit: number;
  return_rate: number | null;
  realized: number;
  unrealized: number;
  contributions: SecurityContribution[];
  allocation: AllocationSlice[];
  etf_value: number;
  stock_value: number;
  industry_allocation: AllocationSlice[];
  deviations: WeightDeviation[];
};

type TradeRow = {
  security_id: string;
  symbol: string;
  name: string | null;
  security_type: string;
  industry: string | null;
  trade_date: Date;
  side: "buy" | "sell";
  quantity: string;
  price: string;
  fee: string;
};

type Position = { qty: number; cost: number };

function isoDay(d: Date | string): string {
  return typeof d === "string" ? d.slice(0, 10) : formatIsoDate(d);
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return formatIsoDate(d);
}

function applyTrade(pos: Position, t: TradeRow): number {
  const q = toNumber(t.quantity);
  const p = toNumber(t.price);
  const fee = toNumber(t.fee);

  if (t.side === "buy") {
    pos.cost += q * p + fee;
    pos.qty += q;
    return 0;
  }

  if (pos.qty <= 0) return 0;
  const avg = pos.cost / pos.qty;
  const sellQty = Math.min(q, pos.qty);
  const costBasis = avg * sellQty;
  const tax = q * p * SELL_TAX_RATE;
  const realized = q * p - fee - tax - costBasis;
  pos.cost -= costBasis;
  pos.qty -= sellQty;
  if (pos.qty <= 0) {
    pos.qty = 0;
    pos.cost = 0;
  }
  return realized;
}

async function loadTrades(): Promise<TradeRow[]> {
  const sql = getDb();
  return sql<TradeRow[]>`
    select
      t.security_id, s.symbol, s.name, s.security_type, s.industry,
      t.trade_date, t.side, t.quantity, t.price,
      coalesce(t.manual_fee, 0) as fee
    from trades t
    join securities s on s.id = t.security_id
    order by t.trade_date asc, t.created_at asc
  `;
}

async function loadPricesAsOf(asOf: string, securityIds: string[]): Promise<Map<string, number>> {
  if (securityIds.length === 0) return new Map();
  const sql = getDb();
  const rows = await sql<{ security_id: string; price: string }[]>`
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
  return new Map(rows.map((r) => [r.security_id, toNumber(r.price)]));
}

async function loadNetDeposit(from: string, to: string): Promise<number> {
  const sql = getDb();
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
      where flow_date >= ${from} and flow_date <= ${to}
      union all
      -- 生活支出／收入計入淨入金（提領／入金），轉帳不計
      select net
      from ledger_cash_effects
      where is_external
        and effect_date >= ${from}
        and effect_date <= ${to}
      union all
      -- 共用人的入出金不算我的；共用人轉給我的錢算我的入金
      select -net
      from shared_owner_effects
      where effect_date >= ${from}
        and effect_date <= ${to}
    ) t
  `;
  return toNumber(row?.net);
}

function snapshotUnrealized(
  positions: Map<string, Position>,
  prices: Map<string, number>
): Map<string, { qty: number; cost: number; market: number; unrealized: number }> {
  const out = new Map<string, { qty: number; cost: number; market: number; unrealized: number }>();
  for (const [id, pos] of positions) {
    if (pos.qty <= 0) continue;
    const market = pos.qty * (prices.get(id) ?? 0);
    out.set(id, {
      qty: pos.qty,
      cost: pos.cost,
      market,
      unrealized: market - pos.cost,
    });
  }
  return out;
}

export async function getPerformanceReport(options: {
  from: string;
  to: string;
  maxWeight?: number;
}): Promise<PerformanceReport> {
  const from = options.from;
  const to = options.to;
  const maxWeight = options.maxWeight ?? DEFAULT_MAX_SINGLE_WEIGHT;
  const startAsOf = addDays(from, -1);

  const trades = await loadTrades();
  const ids = [...new Set(trades.map((t) => t.security_id))];
  const pricesStart = await loadPricesAsOf(startAsOf, ids);
  const pricesEnd = await loadPricesAsOf(to, ids);
  const startCash = await computeCashAsOf(startAsOf);
  const endCash = await computeCashAsOf(to);
  const netDeposit = await loadNetDeposit(from, to);

  const positions = new Map<string, Position>();
  const meta = new Map<string, { symbol: string; name: string | null; security_type: string; industry: string | null }>();
  const realizedBySec = new Map<string, number>();

  function ensure(id: string): Position {
    const cur = positions.get(id);
    if (cur) return cur;
    const created = { qty: 0, cost: 0 };
    positions.set(id, created);
    return created;
  }

  // 先走到區間前一日，拍期初未實現
  for (const t of trades) {
    if (isoDay(t.trade_date) > startAsOf) break;
    meta.set(t.security_id, { symbol: t.symbol, name: t.name, security_type: t.security_type, industry: t.industry });
    applyTrade(ensure(t.security_id), t);
  }
  const startSnap = snapshotUnrealized(positions, pricesStart);

  // 再走完區間內交易，累計已實現
  for (const t of trades) {
    const day = isoDay(t.trade_date);
    if (day < from) continue;
    if (day > to) break;
    meta.set(t.security_id, { symbol: t.symbol, name: t.name, security_type: t.security_type, industry: t.industry });
    const realized = applyTrade(ensure(t.security_id), t);
    realizedBySec.set(t.security_id, (realizedBySec.get(t.security_id) ?? 0) + realized);
  }

  const endSnap = snapshotUnrealized(positions, pricesEnd);

  const allIds = new Set([...startSnap.keys(), ...endSnap.keys(), ...realizedBySec.keys()]);
  const contributions: SecurityContribution[] = [];

  for (const id of allIds) {
    const info = meta.get(id);
    if (!info) continue;
    const end = endSnap.get(id);
    const start = startSnap.get(id);
    const realized = realizedBySec.get(id) ?? 0;
    const unrealized = end?.unrealized ?? 0;
    const periodPnl = realized + unrealized - (start?.unrealized ?? 0);
    contributions.push({
      security_id: id,
      symbol: info.symbol,
      name: info.name,
      security_type: info.security_type,
      industry: info.industry,
      quantity: end?.qty ?? 0,
      total_cost: end?.cost ?? 0,
      market_value: end?.market ?? 0,
      realized_period: realized,
      unrealized,
      period_pnl: periodPnl,
      weight: 0,
    });
  }

  const endEquity = contributions.reduce((s, c) => s + c.market_value, 0);
  const startEquity = [...startSnap.values()].reduce((s, x) => s + x.market, 0);
  for (const c of contributions) {
    c.weight = endEquity > 0 ? c.market_value / endEquity : 0;
  }
  contributions.sort((a, b) => b.period_pnl - a.period_pnl);

  const startAssets = startCash + startEquity;
  const endAssets = endCash + endEquity;
  const profit = endAssets - startAssets - netDeposit;
  const realized = contributions.reduce((s, c) => s + c.realized_period, 0);
  const unrealized = contributions.reduce((s, c) => s + c.unrealized, 0);

  const held = contributions.filter((c) => c.market_value > 0);
  const etfValue = held.filter((c) => c.security_type === "ETF").reduce((s, c) => s + c.market_value, 0);
  const stockValue = endEquity - etfValue;

  const deviations: WeightDeviation[] = held
    .filter((c) => c.weight > maxWeight)
    .map((c) => ({
      symbol: c.symbol,
      name: c.name,
      weight: c.weight,
      limit: maxWeight,
    }))
    .sort((a, b) => b.weight - a.weight);

  const industryMap = new Map<string, number>();
  for (const c of held) {
    const key = c.industry?.trim() || "未分類";
    industryMap.set(key, (industryMap.get(key) ?? 0) + c.market_value);
  }
  const industry_allocation = [...industryMap.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  return {
    from,
    to,
    cost_method: COST_METHOD,
    start_cash: startCash,
    start_equity: startEquity,
    start_assets: startAssets,
    end_cash: endCash,
    end_equity: endEquity,
    end_assets: endAssets,
    net_deposit: netDeposit,
    profit,
    return_rate: startAssets > 0 ? profit / startAssets : null,
    realized,
    unrealized,
    contributions,
    allocation: held
      .slice()
      .sort((a, b) => b.market_value - a.market_value)
      .map((c) => ({ name: `${c.symbol}${c.name ? ` ${c.name}` : ""}`, value: c.market_value })),
    etf_value: etfValue,
    stock_value: stockValue,
    industry_allocation,
    deviations,
  };
}

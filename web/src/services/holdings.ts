import { getDb } from "@/lib/db";
import { toNumber } from "@/lib/money";
import { formatIsoDate } from "@/lib/dates";

export type Holding = {
  security_id: string;
  symbol: string;
  name: string | null;
  security_type: string;
  industry: string | null;
  quantity: number;
  average_cost: number;
  total_cost: number;
  latest_price: number;
  market_value: number;
  unrealized_pnl: number;
  return_rate: number;
  price_date: string | null;
  price_source: string | null;
  price_updated_at: string | null;
};

type TradeRow = {
  side: "buy" | "sell";
  quantity: string;
  price: string;
  fee: string;
  tax: string;
};

/** 移動平均成本法計算持股 */
function computeHoldingFromTrades(
  symbol: string,
  name: string | null,
  securityId: string,
  securityType: string,
  industry: string | null,
  trades: TradeRow[],
  latestPrice: number,
  priceMeta: { price_date: Date | null; source: string | null; created_at: Date | null }
): Holding | null {
  let qty = 0;
  let totalCost = 0;

  // 依日期排序（由 service 層查詢時已排序）
  for (const t of trades) {
    const q = toNumber(t.quantity);
    const p = toNumber(t.price);
    const fee = toNumber(t.fee);

    if (t.side === "buy") {
      totalCost += q * p + fee;
      qty += q;
    } else {
      if (qty <= 0) continue;
      const avg = totalCost / qty;
      const sellQty = Math.min(q, qty);
      totalCost -= avg * sellQty;
      qty -= sellQty;
    }
  }

  if (qty <= 0) return null;

  const averageCost = totalCost / qty;
  const marketValue = qty * latestPrice;

  return {
    security_id: securityId,
    symbol,
    name,
    security_type: securityType,
    industry,
    quantity: qty,
    average_cost: averageCost,
    total_cost: totalCost,
    latest_price: latestPrice,
    market_value: marketValue,
    unrealized_pnl: marketValue - totalCost,
    return_rate: totalCost > 0 ? (marketValue - totalCost) / totalCost : 0,
    price_date: priceMeta.price_date ? formatIsoDate(priceMeta.price_date) : null,
    price_source: priceMeta.source,
    price_updated_at: priceMeta.created_at?.toISOString() ?? null,
  };
}

export async function listHoldings(): Promise<Holding[]> {
  const { holdings } = await listHoldingsWithSecurities();
  return holdings;
}

/** 持股 + 全部標的（總覽工具列下拉可共用，避免再查一次 securities） */
export async function listHoldingsWithSecurities(): Promise<{
  holdings: Holding[];
  securities: { id: string; symbol: string; name: string | null }[];
}> {
  const sql = getDb();

  // 三次查詢取代 1 + 2N 次；分組與計算在 service 層完成。
  // 查詢刻意循序執行：postgres.js 會把並行查詢 pipeline 到同一條連線，
  // Supabase 交易模式 pooler 不支援 pipeline，會讓請求卡住。
  const securities = await sql<
    { id: string; symbol: string; name: string | null; security_type: string; industry: string | null }[]
  >`
    select id, symbol, name, security_type, industry from securities
  `;
  const trades = await sql<(TradeRow & { security_id: string })[]>`
    select t.security_id, t.side, t.quantity, t.price,
      coalesce(t.manual_fee, 0) as fee,
      case when t.side = 'sell' then (t.quantity * t.price) * 0.003 else 0 end as tax
    from trades t
    order by t.trade_date asc, t.created_at asc
  `;
  const prices = await sql<
    {
      security_id: string;
      price: string | null;
      price_date: Date | null;
      source: string | null;
      created_at: Date | null;
    }[]
  >`
    select distinct on (security_id)
      security_id, price, price_date, source, created_at
    from security_prices
    order by security_id, price_date desc, created_at desc
  `;

  const tradesBySecurity = new Map<string, TradeRow[]>();
  for (const t of trades) {
    const list = tradesBySecurity.get(t.security_id);
    if (list) list.push(t);
    else tradesBySecurity.set(t.security_id, [t]);
  }

  const priceBySecurity = new Map<
    string,
    { price: number; price_date: Date | null; source: string | null; created_at: Date | null }
  >();
  for (const p of prices) {
    priceBySecurity.set(p.security_id, {
      price: toNumber(p.price),
      price_date: p.price_date,
      source: p.source,
      created_at: p.created_at,
    });
  }

  const holdings: Holding[] = [];
  for (const sec of securities) {
    const meta = priceBySecurity.get(sec.id);
    const holding = computeHoldingFromTrades(
      sec.symbol,
      sec.name,
      sec.id,
      sec.security_type,
      sec.industry,
      tradesBySecurity.get(sec.id) ?? [],
      meta?.price ?? 0,
      {
        price_date: meta?.price_date ?? null,
        source: meta?.source ?? null,
        created_at: meta?.created_at ?? null,
      }
    );
    if (holding) holdings.push(holding);
  }

  return {
    holdings: holdings.sort((a, b) => b.market_value - a.market_value),
    securities: securities.map((s) => ({ id: s.id, symbol: s.symbol, name: s.name })),
  };
}

// --- 價格歷史（sparkline 用） ---

export type PricePoint = {
  date: string;
  price: number;
};

/** 取得每檔持股最近 30 筆歷史價格（供 sparkline） */
export async function getPriceHistoryMap(): Promise<Map<string, PricePoint[]>> {
  const sql = getDb();
  // 先用 45 曆日縮小範圍（約 30 個交易日），再用 window 每檔只取最近 30 筆
  const rows = await sql<{ security_id: string; price_date: Date; price: string }[]>`
    select security_id, price_date, price
    from (
      select
        security_id,
        price_date,
        price,
        row_number() over (partition by security_id order by price_date desc) as rn
      from security_prices
      where price_date >= (current_date - interval '45 days')
    ) t
    where rn <= 30
    order by security_id, price_date asc
  `;
  const map = new Map<string, PricePoint[]>();
  for (const r of rows) {
    const list = map.get(r.security_id) ?? [];
    list.push({ date: formatIsoDate(r.price_date), price: toNumber(r.price) });
    map.set(r.security_id, list);
  }
  return map;
}

/** 取得單一股票的交易明細（股票詳情 modal 用） */
export async function getTradesForSecurity(securityId: string) {
  const sql = getDb();
  return sql<
    {
      id: string;
      trade_date: Date;
      side: string;
      quantity: string;
      price: string;
      cash_impact: string;
      reason: string | null;
      account_name: string;
    }[]
  >`
    select t.id, t.trade_date, t.side, t.quantity, t.price, ta.cash_impact,
           t.reason, a.name as account_name
    from trades t
    join trade_amounts ta on ta.id = t.id
    join accounts a on a.id = t.account_id
    where t.security_id = ${securityId}
    order by t.trade_date desc
  `;
}

export function sumMarketValue(holdings: Holding[]): number {
  return holdings.reduce((sum, h) => sum + h.market_value, 0);
}

export function sumUnrealizedPnl(holdings: Holding[]): number {
  return holdings.reduce((sum, h) => sum + h.unrealized_pnl, 0);
}

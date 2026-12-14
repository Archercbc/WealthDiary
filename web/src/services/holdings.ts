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
  // 賣出日期若早於買入（匯入資料顛倒），不能直接 skip，否則淨部位會少扣一次賣出
  let pendingSellQty = 0;

  function applySell(q: number) {
    if (qty <= 1e-9) {
      pendingSellQty += q;
      return;
    }
    const avg = totalCost / qty;
    const sellQty = Math.min(q, qty);
    totalCost -= avg * sellQty;
    qty -= sellQty;
    const rest = q - sellQty;
    if (rest > 1e-9) pendingSellQty += rest;
  }

  for (const t of trades) {
    const q = toNumber(t.quantity);
    const p = toNumber(t.price);
    const fee = toNumber(t.fee);

    if (t.side === "buy") {
      totalCost += q * p + fee;
      qty += q;
      if (pendingSellQty > 1e-9) {
        const matched = Math.min(pendingSellQty, qty);
        applySell(matched);
        pendingSellQty -= matched;
      }
    } else {
      applySell(q);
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
  // 光罩匯入日期顛倒：冪等 UPDATE，修過之後 0 列，可安全每次跑
  await repairInverted2338Dates(sql);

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

/** Notion 把光罩買入寫成 3/19、賣出寫成 3/11；條件綁舊值，修過不會再改。 */
async function repairInverted2338Dates(sql: ReturnType<typeof getDb>) {
  await sql`
    update trades t
    set trade_date = case
      when t.side = 'buy' then date '2026-03-11'
      when t.side = 'sell' then date '2026-03-19'
      else t.trade_date
    end
    from securities s
    where t.security_id = s.id
      and s.symbol = '2338'
      and (
        (t.side = 'buy' and t.trade_date = date '2026-03-19')
        or (t.side = 'sell' and t.trade_date = date '2026-03-11')
      )
  `;
}

// --- 已結清持股（曾經持有、目前股數為 0） ---

export type ClosedPosition = {
  security_id: string;
  symbol: string;
  name: string | null;
  security_type: string;
  first_buy_date: string;
  last_sell_date: string;
  holding_days: number;
  total_buy_quantity: number;
  total_buy_cost: number;
  realized_pnl: number;
  return_rate: number;
  trade_count: number;
  last_sell_reason: string | null;
};

type ClosedTradeRow = TradeRow & {
  security_id: string;
  symbol: string;
  name: string | null;
  security_type: string;
  trade_date: Date;
  reason: string | null;
};

/**
 * 已清倉標的：listHoldings 在股數歸零時回傳 null，這些標的會從所有頁面消失，
 * 所以這裡獨立從 trades 重算一次，保留買賣時間與已實現損益。
 */
export async function listClosedPositions(): Promise<ClosedPosition[]> {
  const sql = getDb();
  await repairInverted2338Dates(sql);
  const trades = await sql<ClosedTradeRow[]>`
    select t.security_id, s.symbol, s.name, s.security_type,
      t.trade_date, t.side, t.quantity, t.price, t.reason,
      coalesce(t.manual_fee, 0) as fee,
      case when t.side = 'sell' then (t.quantity * t.price) * 0.003 else 0 end as tax
    from trades t
    join securities s on s.id = t.security_id
    order by t.trade_date asc, t.created_at asc
  `;

  const grouped = new Map<string, ClosedTradeRow[]>();
  for (const t of trades) {
    const list = grouped.get(t.security_id);
    if (list) list.push(t);
    else grouped.set(t.security_id, [t]);
  }

  const result: ClosedPosition[] = [];

  for (const [securityId, rows] of grouped) {
    let qty = 0;
    let totalCost = 0;
    let realizedPnl = 0;
    let totalBuyQty = 0;
    let totalBuyCost = 0;
    let firstBuy: Date | null = null;
    let lastSell: Date | null = null;
    let lastSellReason: string | null = null;

    const pendingSells: { q: number; p: number; fee: number; tax: number; date: Date; reason: string | null }[] = [];

    for (const t of rows) {
      const q = toNumber(t.quantity);
      const p = toNumber(t.price);
      const fee = toNumber(t.fee);
      const tax = toNumber(t.tax);

      if (t.side === "buy") {
        totalCost += q * p + fee;
        qty += q;
        totalBuyQty += q;
        totalBuyCost += q * p + fee;
        if (!firstBuy) firstBuy = t.trade_date;
      } else {
        pendingSells.push({ q, p, fee, tax, date: t.trade_date, reason: t.reason });
      }

      while (qty > 1e-9 && pendingSells.length > 0) {
        const s = pendingSells[0];
        const avg = totalCost / qty;
        const sellQty = Math.min(s.q, qty);
        const ratio = s.q > 0 ? sellQty / s.q : 1;
        const costOut = avg * sellQty;
        realizedPnl += sellQty * s.p - s.fee * ratio - s.tax * ratio - costOut;
        totalCost -= costOut;
        qty -= sellQty;
        lastSell = s.date;
        lastSellReason = s.reason;
        s.q -= sellQty;
        s.fee -= s.fee * ratio;
        s.tax -= s.tax * ratio;
        if (s.q <= 1e-9) pendingSells.shift();
      }
    }

    // 浮點誤差可能讓歸零的股數殘留 1e-13，不能直接比 0
    const isClosed = qty <= 1e-6;
    const openedAt = firstBuy;
    const closedAt = lastSell;
    if (!isClosed || !openedAt || !closedAt) continue;

    const first = rows[0];
    const days = Math.round((closedAt.getTime() - openedAt.getTime()) / 86_400_000);

    result.push({
      security_id: securityId,
      symbol: first.symbol,
      name: first.name,
      security_type: first.security_type,
      first_buy_date: formatIsoDate(openedAt),
      last_sell_date: formatIsoDate(closedAt),
      holding_days: days,
      total_buy_quantity: totalBuyQty,
      total_buy_cost: totalBuyCost,
      realized_pnl: realizedPnl,
      return_rate: totalBuyCost > 0 ? realizedPnl / totalBuyCost : 0,
      trade_count: rows.length,
      last_sell_reason: lastSellReason,
    });
  }

  // 最近清倉的排前面
  return result.sort((a, b) => b.last_sell_date.localeCompare(a.last_sell_date));
}

// --- 價格歷史（sparkline 用） ---

export type PricePoint = {
  date: string;
  price: number;
};

/** 取得每檔持股最近 30 筆歷史價格（供 sparkline） */
export async function getPriceHistoryMap(): Promise<Map<string, PricePoint[]>> {
  const sql = getDb();
  // 先用 45 曆日縮小範圍，再每檔只取最近 30 筆，避免撈全表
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
    order by t.trade_date asc, t.created_at asc
  `;
}

export function sumMarketValue(holdings: Holding[]): number {
  return holdings.reduce((sum, h) => sum + h.market_value, 0);
}

export function sumUnrealizedPnl(holdings: Holding[]): number {
  return holdings.reduce((sum, h) => sum + h.unrealized_pnl, 0);
}

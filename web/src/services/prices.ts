import { getDb } from "@/lib/db";
import { formatIsoDate } from "@/lib/dates";

const TWSE_DAY_ALL = "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL";
const TPEX_CLOSE = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes";

export type PriceUpdateResult = {
  updated: number;
  failed: number;
  skipped: number;
  failures: { symbol: string; reason: string }[];
  price_date: string | null;
  updated_at: string;
  /** 同步寫入 security_ohlc 的當日 K 棒筆數 */
  ohlc_upserted: number;
};

export type PriceStatus = {
  last_updated_at: string | null;
  last_price_date: string | null;
  priced_count: number;
  total_count: number;
  source_label: string | null;
};

type TwseRow = {
  Code?: string;
  Date?: string;
  OpeningPrice?: string;
  HighestPrice?: string;
  LowestPrice?: string;
  ClosingPrice?: string;
  TradeVolume?: string;
};
type TpexRow = {
  SecuritiesCompanyCode?: string;
  Close?: string;
  ClosePrice?: string;
  Date?: string;
};

type DayOhlc = {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};

function parsePrice(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, "").trim();
  if (!cleaned || cleaned === "--" || cleaned === "-") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** TWSE Date 欄位可能是民國 YYYMMDD，轉成 ISO date */
function parseTwseDate(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (/^\d{8}$/.test(s) && Number(s.slice(0, 3)) < 200) {
    const rocYear = Number(s.slice(0, 3));
    const month = s.slice(3, 5);
    const day = s.slice(5, 7);
    return `${rocYear + 1911}-${month}-${day}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return null;
}

/** 帶重試的 fetch：大回應的 TPEx API 容易被網路中斷 */
async function fetchWithRetry(url: string, retries = 2): Promise<Response> {
  let lastErr: Error | null = null;
  for (let i = 0; i <= retries; i++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "WealthDiary/1.0" },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      return res;
    } catch (e) {
      clearTimeout(timeout);
      lastErr = e instanceof Error ? e : new Error(String(e));
      if (i < retries) await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
  throw lastErr ?? new Error("fetch failed");
}

async function fetchTwseMap(): Promise<{
  prices: Map<string, number>;
  ohlc: Map<string, DayOhlc>;
  tradeDate: string | null;
}> {
  const res = await fetchWithRetry(TWSE_DAY_ALL);
  if (!res.ok) throw new Error(`TWSE API 回應 ${res.status}`);

  const rows = (await res.json()) as TwseRow[];
  const prices = new Map<string, number>();
  const ohlc = new Map<string, DayOhlc>();
  let tradeDate: string | null = null;

  for (const row of rows) {
    const code = row.Code?.trim();
    const close = parsePrice(row.ClosingPrice);
    if (!code || close == null) continue;
    prices.set(code, close);
    if (!tradeDate) tradeDate = parseTwseDate(row.Date);

    const open = parsePrice(row.OpeningPrice);
    const high = parsePrice(row.HighestPrice);
    const low = parsePrice(row.LowestPrice);
    if (open != null && high != null && low != null) {
      const vol = parsePrice(row.TradeVolume);
      ohlc.set(code, { open, high, low, close, volume: vol });
    }
  }

  return { prices, ohlc, tradeDate };
}

async function fetchTpexMap(): Promise<{ prices: Map<string, number>; tradeDate: string | null }> {
  const res = await fetchWithRetry(TPEX_CLOSE, 3);
  if (!res.ok) throw new Error(`TPEx API 回應 ${res.status}`);

  const text = await res.text();
  let rows: TpexRow[];
  try { rows = JSON.parse(text) as TpexRow[]; } catch {
    throw new Error(`TPEx 回傳非 JSON（長度 ${text.length}）`);
  }

  const prices = new Map<string, number>();
  let tradeDate: string | null = null;

  for (const row of rows) {
    const code = row.SecuritiesCompanyCode?.trim();
    const price = parsePrice(row.Close ?? row.ClosePrice);
    if (!code || price == null) continue;
    prices.set(code, price);
    if (!tradeDate) tradeDate = parseTwseDate(row.Date);
  }

  return { prices, tradeDate };
}

/** 從 TWSE / TPEx 盤後資料更新 security_prices；失敗標的保留舊價 */
export async function updateLatestPricesFromMarket(): Promise<PriceUpdateResult> {
  const sql = getDb();
  const securities = await sql<{ id: string; symbol: string }[]>`
    select id, symbol from securities order by symbol
  `;

  // 任一來源失敗不阻斷整個更新流程
  let twse: {
    prices: Map<string, number>;
    ohlc: Map<string, DayOhlc>;
    tradeDate: string | null;
  } = { prices: new Map(), ohlc: new Map(), tradeDate: null };
  let tpex: { prices: Map<string, number>; tradeDate: string | null } = { prices: new Map(), tradeDate: null };
  const sourceErrors: string[] = [];

  try { twse = await fetchTwseMap(); } catch (e) {
    sourceErrors.push(`TWSE: ${e instanceof Error ? e.message : "連線失敗"}`);
  }
  try { tpex = await fetchTpexMap(); } catch (e) {
    sourceErrors.push(`TPEx: ${e instanceof Error ? e.message : "連線失敗"}`);
  }

  if (twse.prices.size === 0 && tpex.prices.size === 0) {
    throw new Error(`所有價格來源皆無法取得資料。${sourceErrors.join(" / ")}`);
  }

  const priceDate = twse.tradeDate ?? tpex.tradeDate ?? new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();

  const priceRows: {
    security_id: string;
    price_date: string;
    price: number;
    source: string;
  }[] = [];
  const ohlcRows: {
    security_id: string;
    trade_date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number | null;
    source: string;
  }[] = [];
  const failures: { symbol: string; reason: string }[] = [];
  let failed = 0;

  for (const sec of securities) {
    let price: number | null = null;
    let source: "twse" | "tpex" | null = null;

    if (twse.prices.has(sec.symbol)) {
      price = twse.prices.get(sec.symbol)!;
      source = "twse";
    } else if (tpex.prices.has(sec.symbol)) {
      price = tpex.prices.get(sec.symbol)!;
      source = "tpex";
    }

    if (price == null || !source) {
      failed += 1;
      failures.push({ symbol: sec.symbol, reason: "TWSE / TPEx 皆無收盤價" });
      continue;
    }

    priceRows.push({ security_id: sec.id, price_date: priceDate, price, source });

    // 上市股：同一筆 STOCK_DAY_ALL 已含開高低收，一併寫入日 K
    const day = twse.ohlc.get(sec.symbol);
    if (day) {
      ohlcRows.push({
        security_id: sec.id,
        trade_date: priceDate,
        open: day.open,
        high: day.high,
        low: day.low,
        close: day.close,
        volume: day.volume,
        source: "twse",
      });
    }
  }

  let updated = 0;
  const skipped = 0;
  let ohlcUpserted = 0;

  if (priceRows.length > 0) {
    const result = await sql`
      insert into security_prices ${sql(priceRows, "security_id", "price_date", "price", "source")}
      on conflict (security_id, price_date, source)
      do update set price = excluded.price, created_at = now()
      returning id
    `;
    updated = result.length;
  }

  if (ohlcRows.length > 0) {
    const result = await sql`
      insert into security_ohlc ${sql(ohlcRows, "security_id", "trade_date", "open", "high", "low", "close", "volume", "source")}
      on conflict (security_id, trade_date) do update set
        open = excluded.open, high = excluded.high, low = excluded.low,
        close = excluded.close, volume = excluded.volume, source = excluded.source
      returning id
    `;
    ohlcUpserted = result.length;
  }

  return {
    updated,
    failed,
    skipped,
    failures,
    price_date: priceDate,
    updated_at: now,
    ohlc_upserted: ohlcUpserted,
  };
}

export async function getPriceStatus(): Promise<PriceStatus> {
  const sql = getDb();

  const [counts] = await sql<{ total: string; priced: string }[]>`
    select
      (select count(*) from securities) as total,
      (select count(distinct security_id) from latest_security_prices) as priced
  `;

  const [latest] = await sql<
    { price_date: Date | null; source: string | null; created_at: Date | null }[]
  >`
    select price_date, source, created_at
    from security_prices
    order by created_at desc
    limit 1
  `;

  const sourceLabel =
    latest?.source === "twse"
      ? "TWSE 盤後"
      : latest?.source === "tpex"
        ? "TPEx 盤後"
        : latest?.source === "notion"
          ? "初始匯入"
          : latest?.source === "manual"
            ? "手動"
            : latest?.source ?? null;

  return {
    last_updated_at: latest?.created_at?.toISOString() ?? null,
    last_price_date: latest?.price_date ? formatIsoDate(latest.price_date) : null,
    priced_count: Number(counts?.priced ?? 0),
    total_count: Number(counts?.total ?? 0),
    source_label: sourceLabel,
  };
}

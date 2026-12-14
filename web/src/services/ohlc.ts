import { getDb } from "@/lib/db";
import { formatIsoDate } from "@/lib/dates";

/** 一根 K 棒 */
export type Candle = {
  date: string; // ISO yyyy-mm-dd
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};

/** K 棒 + 均線（均線資料不足時為 null） */
export type CandleWithMA = Candle & {
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
};

/** 圖表上的買賣標記 */
export type TradeMarker = {
  trade_id: string;
  date: string;
  side: "buy" | "sell";
  price: number;
  quantity: number;
};

const TWSE_STOCK_DAY = "https://www.twse.com.tw/exchangeReport/STOCK_DAY";
const TPEX_STOCK_DAY = "https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock";

/** STOCK_DAY 官方無公開限流數字；實測建議 ≥600ms，避免被斷線 */
export const OHLC_REQUEST_DELAY_MS = 600;
/** Cron 單次最多回填幾檔（× months × delay 須 < maxDuration 60s） */
export const OHLC_BATCH_LIMIT = 3;

function toNumber(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/,/g, "").trim();
  if (!cleaned || cleaned === "--" || cleaned === "-" || cleaned === "---") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** 民國 115/08/03 → 2026-08-03 */
function rocToIso(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})$/);
  if (!m) return null;
  const year = Number(m[1]) + 1911;
  return `${year}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

async function fetchJson(url: string, retries = 2): Promise<unknown> {
  let lastErr: Error | null = null;
  for (let i = 0; i <= retries; i++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "WealthDiary/1.0" },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return JSON.parse(await res.text());
    } catch (e) {
      clearTimeout(timeout);
      lastErr = e instanceof Error ? e : new Error(String(e));
      if (i < retries) await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr ?? new Error("fetch failed");
}

/** 上市：欄位為 [日期,成交股數,成交金額,開,高,低,收,漲跌,筆數] */
async function fetchTwseMonth(symbol: string, year: number, month: number): Promise<Candle[]> {
  const date = `${year}${String(month).padStart(2, "0")}01`;
  const json = (await fetchJson(
    `${TWSE_STOCK_DAY}?response=json&date=${date}&stockNo=${symbol}`
  )) as { stat?: string; data?: unknown[][] };

  if (json.stat !== "OK" || !Array.isArray(json.data)) return [];
  return json.data.flatMap((row) => {
    const d = rocToIso(row[0]);
    const open = toNumber(row[3]);
    const high = toNumber(row[4]);
    const low = toNumber(row[5]);
    const close = toNumber(row[6]);
    if (!d || open == null || high == null || low == null || close == null) return [];
    return [{ date: d, open, high, low, close, volume: toNumber(row[1]) }];
  });
}

/** 上櫃：欄位為 [日期,成交張數,成交仟元,開,高,低,收,漲跌,筆數]，成交量單位為張 */
async function fetchTpexMonth(symbol: string, year: number, month: number): Promise<Candle[]> {
  const date = `${year}/${String(month).padStart(2, "0")}/01`;
  const json = (await fetchJson(
    `${TPEX_STOCK_DAY}?code=${symbol}&date=${date}&id=&response=json`
  )) as { tables?: { data?: unknown[][] }[] };

  const rows = json.tables?.[0]?.data;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const d = rocToIso(row[0]);
    const open = toNumber(row[3]);
    const high = toNumber(row[4]);
    const low = toNumber(row[5]);
    const close = toNumber(row[6]);
    if (!d || open == null || high == null || low == null || close == null) return [];
    const lots = toNumber(row[1]);
    return [{ date: d, open, high, low, close, volume: lots == null ? null : lots * 1000 }];
  });
}

/**
 * 回填單一標的近 N 個月的日 K。
 * 先試 TWSE（上市），無資料再試 TPEx（上櫃）。
 */
export async function backfillOhlc(
  securityId: string,
  symbol: string,
  months = 6
): Promise<{ inserted: number; source: string | null; months_fetched: number }> {
  const sql = getDb();
  const now = new Date();
  let source: string | null = null;
  const all: Candle[] = [];
  let monthsFetched = 0;

  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;

    let candles: Candle[] = [];
    // 已知來源就不重複試另一個市場，減少請求數
    if (source !== "tpex") {
      try { candles = await fetchTwseMonth(symbol, year, month); } catch { candles = []; }
      if (candles.length > 0) source = "twse";
    }
    if (candles.length === 0 && source !== "twse") {
      try { candles = await fetchTpexMonth(symbol, year, month); } catch { candles = []; }
      if (candles.length > 0) source = "tpex";
    }

    if (candles.length > 0) monthsFetched += 1;
    all.push(...candles);
    await new Promise((r) => setTimeout(r, OHLC_REQUEST_DELAY_MS));
  }

  if (all.length === 0) return { inserted: 0, source: null, months_fetched: 0 };

  const rows = all.map((c) => ({
    security_id: securityId,
    trade_date: c.date,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    source: source ?? "twse",
  }));

  await sql`
    insert into security_ohlc ${sql(rows, "security_id", "trade_date", "open", "high", "low", "close", "volume", "source")}
    on conflict (security_id, trade_date) do update set
      open = excluded.open, high = excluded.high, low = excluded.low,
      close = excluded.close, volume = excluded.volume, source = excluded.source
  `;

  return { inserted: rows.length, source, months_fetched: monthsFetched };
}

/** 以收盤價算移動平均；前 period-1 筆補 null */
function movingAverage(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= period) sum -= closes[i - period];
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

/**
 * 讀取 K 線與均線。
 * 多取 59 筆前置資料讓最前面的 K 棒也有 MA60，回傳時再裁掉。
 * months：可見區間（約每月 22 交易日）；limit 可再覆寫筆數上限。
 */
export async function getCandles(
  securityId: string,
  options: { limit?: number; months?: number } = {}
): Promise<CandleWithMA[]> {
  const months =
    options.months != null && options.months > 0 ? Math.min(Math.floor(options.months), 36) : null;
  const limit = Math.min(
    options.limit != null && options.limit > 0
      ? Math.floor(options.limit)
      : months
        ? months * 22
        : 120,
    800
  );

  const sql = getDb();
  const rows = await sql<
    { trade_date: Date; open: string; high: string; low: string; close: string; volume: string | null }[]
  >`
    select trade_date, open, high, low, close, volume
    from (
      select trade_date, open, high, low, close, volume
      from security_ohlc
      where security_id = ${securityId}
      order by trade_date desc
      limit ${limit + 59}
    ) t
    order by trade_date asc
  `;

  if (rows.length === 0) return [];

  const candles: Candle[] = rows.map((r) => ({
    date: formatIsoDate(r.trade_date),
    open: Number(r.open),
    high: Number(r.high),
    low: Number(r.low),
    close: Number(r.close),
    volume: r.volume == null ? null : Number(r.volume),
  }));

  const closes = candles.map((c) => c.close);
  const ma5 = movingAverage(closes, 5);
  const ma20 = movingAverage(closes, 20);
  const ma60 = movingAverage(closes, 60);

  const withMA = candles.map((c, i) => ({ ...c, ma5: ma5[i], ma20: ma20[i], ma60: ma60[i] }));
  return withMA.slice(-limit);
}

export type OhlcBatchResult = {
  processed: number;
  inserted: number;
  remaining: number;
  failures: { symbol: string; reason: string }[];
  symbols: string[];
};

/**
 * 批次回填歷史日 K：優先處理尚無資料或資料最少的標的。
 * Rate limit 估算（15 檔 × 6 個月）：
 *   90 次 STOCK_DAY × 600ms ≈ 54s → 超過 Vercel 60s 上限不安全
 *   故每次只處理 OHLC_BATCH_LIMIT=3 檔：3×6×0.6s ≈ 11s
 * 每日 Cron 跑一次，約 5 天可補完全部標的歷史。
 * 當日上市 K 棒已由 STOCK_DAY_ALL 在股價更新時寫入，不必再打 STOCK_DAY。
 */
export async function syncOhlcBatch(options?: {
  limit?: number;
  months?: number;
}): Promise<OhlcBatchResult> {
  const limit = options?.limit ?? OHLC_BATCH_LIMIT;
  const months = options?.months ?? 6;
  const sql = getDb();

  // 優先：無資料 → 筆數少 → 最後交易日較舊
  const candidates = await sql<{ id: string; symbol: string; n: string }[]>`
    select s.id, s.symbol, coalesce(c.n, 0)::text as n
    from securities s
    left join (
      select security_id, count(*)::int as n, max(trade_date) as max_d
      from security_ohlc
      group by security_id
    ) c on c.security_id = s.id
    order by coalesce(c.n, 0) asc, c.max_d asc nulls first, s.symbol asc
    limit ${limit}
  `;

  const [totalRow] = await sql<{ c: string }[]>`
    select count(*)::text as c from securities s
    where (select count(*) from security_ohlc o where o.security_id = s.id) < 60
  `;
  // remaining ≈ 日 K 不足 60 筆（約 3 個月）的標的數
  const remainingApprox = Number(totalRow?.c ?? 0);

  let inserted = 0;
  const failures: { symbol: string; reason: string }[] = [];
  const symbols: string[] = [];

  for (const sec of candidates) {
    try {
      const result = await backfillOhlc(sec.id, sec.symbol, months);
      inserted += result.inserted;
      symbols.push(sec.symbol);
      if (result.inserted === 0) {
        failures.push({ symbol: sec.symbol, reason: "TWSE / TPEx 無日 K" });
      }
    } catch (e) {
      failures.push({
        symbol: sec.symbol,
        reason: e instanceof Error ? e.message : "回填失敗",
      });
    }
  }

  return {
    processed: candidates.length,
    inserted,
    remaining: Math.max(0, remainingApprox - candidates.length),
    failures,
    symbols,
  };
}

/** 該標的所有交易，供圖上買賣標記使用 */
export async function getTradeMarkers(securityId: string): Promise<TradeMarker[]> {
  const sql = getDb();
  const rows = await sql<
    { id: string; trade_date: Date; side: string; price: string; quantity: string }[]
  >`
    select id, trade_date, side, price, quantity
    from trades
    where security_id = ${securityId}
    order by trade_date asc
  `;

  return rows.map((r) => ({
    trade_id: r.id,
    date: formatIsoDate(r.trade_date),
    side: r.side === "sell" ? "sell" : "buy",
    price: Number(r.price),
    quantity: Number(r.quantity),
  }));
}

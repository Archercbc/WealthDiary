import { getDb } from "@/lib/db";
import { listHoldings } from "@/services/holdings";

const LINE_PUSH = "https://api.line.me/v2/bot/message/push";
const MIS_QUOTE = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp";

type Market = "tse" | "otc" | "both";

export type NoonMaRow = {
  symbol: string;
  name: string | null;
  quantity: number;
  price: number | null;
  ma5: number | null;
  /** 有成交價且已算出昨日 MA5 時才有結論 */
  broken: boolean | null;
};

/** 台北今天的日期，用來排除「今日」K 棒，均線只算到昨日收盤 */
function taipeiToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
}

function marketOf(source: string | null): Market {
  if (source === "twse") return "tse";
  if (source === "tpex") return "otc";
  return "both";
}

function fmt(n: number): string {
  return n.toLocaleString("zh-TW", { maximumFractionDigits: 2 });
}

/** 每檔取昨日（不含今天）最近 5 根收盤的平均；不足 5 根則沒有 MA5 */
async function yesterdayMa5(securityIds: string[], today: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (securityIds.length === 0) return out;

  const sql = getDb();
  const rows = await sql<{ security_id: string; close: string }[]>`
    select security_id, close::text
    from (
      select security_id, close,
        row_number() over (partition by security_id order by trade_date desc) as rn
      from security_ohlc
      where security_id in ${sql(securityIds)}
        and trade_date < ${today}::date
    ) t
    where rn <= 5
  `;

  const buckets = new Map<string, number[]>();
  for (const row of rows) {
    const list = buckets.get(row.security_id) ?? [];
    list.push(Number(row.close));
    buckets.set(row.security_id, list);
  }
  for (const [id, closes] of buckets) {
    if (closes.length < 5) continue;
    const sum = closes.reduce((acc, n) => acc + n, 0);
    out.set(id, sum / 5);
  }
  return out;
}

/**
 * 證交所盤中報價。z 是最新成交價，盤外或尚未成交時是 "-"。
 * 不用昨日收盤充當現價，避免中午誤判跌破。
 */
async function fetchIntradayPrices(
  items: { symbol: string; market: Market }[]
): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  if (items.length === 0) return prices;

  const channels = items.flatMap((item) => {
    if (item.market === "tse") return [`tse_${item.symbol}.tw`];
    if (item.market === "otc") return [`otc_${item.symbol}.tw`];
    return [`tse_${item.symbol}.tw`, `otc_${item.symbol}.tw`];
  });

  const url = `${MIS_QUOTE}?ex_ch=${encodeURIComponent(channels.join("|"))}&json=1&delay=0`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Referer: "https://mis.twse.com.tw/stock/index.jsp",
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`盤中報價取得失敗（${res.status}）`);
  }

  const data = (await res.json()) as { msgArray?: { c?: string; z?: string }[] };
  for (const row of data.msgArray ?? []) {
    if (!row.c || prices.has(row.c)) continue;
    const price = Number(row.z);
    if (!row.z || row.z === "-" || !Number.isFinite(price) || price <= 0) continue;
    prices.set(row.c, price);
  }
  return prices;
}

function buildMessage(today: string, rows: NoonMaRow[]): string {
  if (rows.length === 0) return `${today} 中午\n目前沒有持股。`;

  const lines = [`${today} 12:00 持股 vs 昨日MA5`];
  const broken = rows.filter((r) => r.broken === true);
  lines.push(broken.length > 0 ? `跌破 ${broken.length} 檔` : "沒有跌破昨日MA5");

  for (const row of rows) {
    const title = `${row.symbol} ${row.name ?? ""}`.trim();
    const qty = `${fmt(row.quantity)}股`;
    if (row.price == null) {
      lines.push(`${title} ${qty}\n尚無成交價`);
      continue;
    }
    if (row.ma5 == null) {
      lines.push(`${title} ${qty}\n現價 ${fmt(row.price)}，日K不足5根`);
      continue;
    }
    const mark = row.broken ? "跌破" : "守住";
    const cmp = row.broken ? "<" : "≥";
    lines.push(`${title} ${qty}\n現價 ${fmt(row.price)} ${cmp} MA5 ${fmt(row.ma5)} ${mark}`);
  }
  return lines.join("\n");
}

async function pushLine(text: string) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const to = process.env.LINE_USER_ID;
  if (!token || !to) {
    throw new Error("缺少 LINE_CHANNEL_ACCESS_TOKEN 或 LINE_USER_ID");
  }

  const res = await fetch(LINE_PUSH, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      to,
      messages: [{ type: "text", text: text.slice(0, 5000) }],
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`LINE 推播失敗（${res.status}）${body.slice(0, 180)}`);
  }
}

/** 讀持股、算昨日 MA5、抓中午成交價，跌破的排在前面，並推一則 LINE */
export async function pushNoonMaCheck(): Promise<{ sent: boolean; rows: NoonMaRow[] }> {
  const today = taipeiToday();
  const holdings = await listHoldings();
  const ma5 = await yesterdayMa5(
    holdings.map((h) => h.security_id),
    today
  );
  const prices = await fetchIntradayPrices(
    holdings.map((h) => ({ symbol: h.symbol, market: marketOf(h.price_source) }))
  );

  const rows: NoonMaRow[] = holdings.map((h) => {
    const price = prices.get(h.symbol) ?? null;
    const ma = ma5.get(h.security_id) ?? null;
    return {
      symbol: h.symbol,
      name: h.name,
      quantity: h.quantity,
      price,
      ma5: ma,
      broken: price != null && ma != null ? price < ma : null,
    };
  });
  rows.sort((a, b) => Number(b.broken === true) - Number(a.broken === true));

  await pushLine(buildMessage(today, rows));
  return { sent: true, rows };
}

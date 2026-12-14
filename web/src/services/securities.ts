import { getDb } from "@/lib/db";

export type Security = {
  id: string;
  symbol: string;
  name: string | null;
  security_type: string;
  industry: string | null;
  strategy: string | null;
  note: string | null;
};

export type CreateSecurityInput = {
  symbol: string;
  name?: string;
  security_type: string;
  strategy?: string;
  note?: string;
  price?: number;
};

export async function listSecurities(): Promise<Security[]> {
  const sql = getDb();
  return sql<Security[]>`
    select * from securities order by symbol
  `;
}

export async function createSecurity(input: CreateSecurityInput): Promise<Security> {
  const sql = getDb();
  const [row] = await sql<Security[]>`
    insert into securities (symbol, name, security_type, strategy, note)
    values (
      ${input.symbol},
      ${input.name ?? null},
      ${input.security_type},
      ${input.strategy ?? null},
      ${input.note ?? null}
    )
    returning *
  `;

  // 若有提供現價，一併寫入 security_prices
  if (input.price != null && input.price > 0) {
    await sql`
      insert into security_prices (security_id, price_date, price, source)
      values (${row.id}, current_date, ${input.price}, 'manual')
      on conflict (security_id, price_date, source) do update set price = excluded.price
    `;
  }

  return row;
}

/**
 * 依代號取得標的，不存在就建立。
 * 買入時使用者只填代號與名稱，不需要先另外維護主檔。
 * symbol 有 unique 約束，衝突時只在原本沒有名稱時補上，不覆蓋既有資料。
 */
export async function getOrCreateSecurityBySymbol(input: {
  symbol: string;
  name?: string;
  security_type?: string;
}): Promise<Security> {
  const sql = getDb();
  const symbol = input.symbol.trim();
  if (!symbol) throw new Error("請輸入股票代號");

  const [row] = await sql<Security[]>`
    insert into securities (symbol, name, security_type)
    values (
      ${symbol},
      ${input.name?.trim() || null},
      ${input.security_type?.trim() || "個股"}
    )
    on conflict (symbol) do update set
      name = coalesce(securities.name, excluded.name),
      updated_at = now()
    returning *
  `;
  return row;
}

export async function upsertSecurityPrice(securityId: string, price: number) {
  const sql = getDb();
  await sql`
    insert into security_prices (security_id, price_date, price, source)
    values (${securityId}, current_date, ${price}, 'manual')
    on conflict (security_id, price_date, source) do update set price = excluded.price
  `;
}

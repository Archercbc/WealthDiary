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

export async function upsertSecurityPrice(securityId: string, price: number) {
  const sql = getDb();
  await sql`
    insert into security_prices (security_id, price_date, price, source)
    values (${securityId}, current_date, ${price}, 'manual')
    on conflict (security_id, price_date, source) do update set price = excluded.price
  `;
}

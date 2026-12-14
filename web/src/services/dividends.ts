import { getDb } from "@/lib/db";
import { toNumber } from "@/lib/money";
import { createCashFlow } from "@/services/cashFlows";

export type Dividend = {
  id: string;
  security_id: string;
  account_id: string;
  symbol: string;
  security_name: string | null;
  account_name: string;
  ex_date: Date | null;
  pay_date: Date;
  shares: string;
  per_share: string;
  amount: string;
  cash_flow_id: string | null;
  note: string | null;
};

export type CreateDividendInput = {
  security_id: string;
  account_id: string;
  ex_date?: string;
  pay_date: string;
  shares: number;
  per_share: number;
  amount?: number;
  note?: string;
};

/** 以迄日持股估算可配股數（使用者仍需確認） */
export async function estimateDividendShares(securityId: string, asOf: string): Promise<number> {
  const sql = getDb();
  const trades = await sql<{ side: string; quantity: string }[]>`
    select side, quantity from trades
    where security_id = ${securityId} and trade_date <= ${asOf}
    order by trade_date asc, created_at asc
  `;
  let qty = 0;
  for (const t of trades) {
    const q = toNumber(t.quantity);
    qty = t.side === "buy" ? qty + q : Math.max(0, qty - q);
  }
  return qty;
}

export async function listDividends(options?: {
  securityId?: string;
  year?: number;
}): Promise<Dividend[]> {
  const sql = getDb();
  const securityId = options?.securityId ?? null;
  const year = options?.year ?? null;
  return sql<Dividend[]>`
    select
      d.id, d.security_id, d.account_id,
      s.symbol, s.name as security_name, a.name as account_name,
      d.ex_date, d.pay_date, d.shares, d.per_share, d.amount,
      d.cash_flow_id, d.note
    from dividends d
    join securities s on s.id = d.security_id
    join accounts a on a.id = d.account_id
    where (${securityId}::uuid is null or d.security_id = ${securityId})
      and (${year}::int is null or extract(year from d.pay_date) = ${year})
    order by d.pay_date desc, d.created_at desc
  `;
}

export async function summarizeDividends(year?: number) {
  const rows = await listDividends({ year });
  const bySecurity = new Map<string, { symbol: string; name: string | null; amount: number }>();
  let total = 0;
  for (const r of rows) {
    const amt = toNumber(r.amount);
    total += amt;
    const cur = bySecurity.get(r.security_id) ?? { symbol: r.symbol, name: r.security_name, amount: 0 };
    cur.amount += amt;
    bySecurity.set(r.security_id, cur);
  }
  return {
    total,
    by_security: [...bySecurity.values()].sort((a, b) => b.amount - a.amount),
  };
}

export async function createDividend(input: CreateDividendInput): Promise<Dividend> {
  const shares = input.shares;
  const perShare = input.per_share;
  if (!(shares > 0) || !(perShare >= 0)) throw new Error("股數與每股金額不正確");
  const amount = input.amount != null && input.amount >= 0 ? input.amount : Math.round(shares * perShare * 100) / 100;

  const sql = getDb();
  const [sec] = await sql<{ symbol: string; name: string | null }[]>`
    select symbol, name from securities where id = ${input.security_id}
  `;
  if (!sec) throw new Error("找不到標的");

  const flow = await createCashFlow({
    flow_date: input.pay_date,
    flow_type: "deposit",
    amount,
    to_account_id: input.account_id,
    title: `股利 ${sec.symbol}`,
    note: input.note ?? `${sec.symbol} 配息 ${perShare}/股 × ${shares} 股`,
  });

  const [row] = await sql<{ id: string }[]>`
    insert into dividends (
      security_id, account_id, ex_date, pay_date, shares, per_share, amount, cash_flow_id, note
    ) values (
      ${input.security_id},
      ${input.account_id},
      ${input.ex_date ?? null},
      ${input.pay_date},
      ${shares},
      ${perShare},
      ${amount},
      ${flow.id},
      ${input.note ?? null}
    )
    returning id
  `;

  const [full] = await sql<Dividend[]>`
    select
      d.id, d.security_id, d.account_id,
      s.symbol, s.name as security_name, a.name as account_name,
      d.ex_date, d.pay_date, d.shares, d.per_share, d.amount,
      d.cash_flow_id, d.note
    from dividends d
    join securities s on s.id = d.security_id
    join accounts a on a.id = d.account_id
    where d.id = ${row.id}
  `;
  return full;
}

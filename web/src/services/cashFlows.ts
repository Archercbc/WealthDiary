import { getDb } from "@/lib/db";

export type CashFlow = {
  id: string;
  title: string | null;
  // date 欄位由 driver 轉為 Date 物件，寫入時才用 ISO 字串
  flow_date: Date;
  flow_type: "transfer" | "deposit" | "withdrawal";
  amount: string;
  from_account_id: string | null;
  to_account_id: string | null;
  note: string | null;
  from_account_name?: string | null;
  to_account_name?: string | null;
};

export type CreateCashFlowInput = {
  flow_date: string;
  flow_type: "transfer" | "deposit" | "withdrawal";
  amount: number;
  from_account_id?: string;
  to_account_id?: string;
  note?: string;
  title?: string;
};

export async function listCashFlows(limit?: number): Promise<CashFlow[]> {
  const sql = getDb();
  return sql<CashFlow[]>`
    select
      cf.id, cf.title, cf.flow_date, cf.flow_type, cf.amount,
      cf.from_account_id, cf.to_account_id, cf.note,
      fa.name as from_account_name,
      ta.name as to_account_name
    from cash_flows cf
    left join accounts fa on fa.id = cf.from_account_id
    left join accounts ta on ta.id = cf.to_account_id
    order by cf.flow_date desc, cf.created_at desc
    ${limit != null ? sql`limit ${limit}` : sql``}
  `;
}

export async function createCashFlow(input: CreateCashFlowInput): Promise<CashFlow> {
  // 基本驗證
  if (input.flow_type === "transfer" && (!input.from_account_id || !input.to_account_id)) {
    throw new Error("轉帳需同時指定轉出與轉入帳戶");
  }
  if (input.flow_type === "deposit" && !input.to_account_id) {
    throw new Error("入金需指定轉入帳戶");
  }
  if (input.flow_type === "withdrawal" && !input.from_account_id) {
    throw new Error("提領需指定轉出帳戶");
  }

  const sql = getDb();
  const [row] = await sql<CashFlow[]>`
    insert into cash_flows (
      title, flow_date, flow_type, amount,
      from_account_id, to_account_id, note
    )
    values (
      ${input.title ?? null},
      ${input.flow_date},
      ${input.flow_type},
      ${input.amount},
      ${input.from_account_id ?? null},
      ${input.to_account_id ?? null},
      ${input.note ?? null}
    )
    returning *
  `;
  return row;
}

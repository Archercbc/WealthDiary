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
  /** 這筆錢從共用人份額進出。轉到我的個人帳戶時，轉入後算我的資產 */
  for_shared_owner: boolean;
  from_account_name?: string | null;
  to_account_name?: string | null;
  from_shared_with?: string | null;
  to_shared_with?: string | null;
};

export type CreateCashFlowInput = {
  flow_date: string;
  flow_type: "transfer" | "deposit" | "withdrawal";
  amount: number;
  from_account_id?: string;
  to_account_id?: string;
  note?: string;
  title?: string;
  for_shared_owner?: boolean;
};

export async function listCashFlows(limit?: number): Promise<CashFlow[]> {
  const sql = getDb();
  return sql<CashFlow[]>`
    select
      cf.id, cf.title, cf.flow_date, cf.flow_type, cf.amount,
      cf.from_account_id, cf.to_account_id, cf.note, cf.for_shared_owner,
      fa.name as from_account_name,
      ta.name as to_account_name,
      fa.shared_with as from_shared_with,
      ta.shared_with as to_shared_with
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
  const forSharedOwner = input.for_shared_owner === true;
  if (forSharedOwner) {
    // 入金看轉入帳戶，提領與轉帳看轉出帳戶：那個帳戶必須有共用人
    const accountId = input.flow_type === "deposit" ? input.to_account_id : input.from_account_id;
    const [account] = await sql<{ shared_with: string | null }[]>`
      select shared_with from accounts where id = ${accountId ?? null}
    `;
    if (!account?.shared_with) throw new Error("這個帳戶沒有設定共用人，不能記成共用人的錢");
  }

  const [row] = await sql<CashFlow[]>`
    insert into cash_flows (
      title, flow_date, flow_type, amount,
      from_account_id, to_account_id, note, for_shared_owner
    )
    values (
      ${input.title ?? null},
      ${input.flow_date},
      ${input.flow_type},
      ${input.amount},
      ${input.from_account_id ?? null},
      ${input.to_account_id ?? null},
      ${input.note ?? null},
      ${forSharedOwner}
    )
    returning *
  `;
  return row;
}

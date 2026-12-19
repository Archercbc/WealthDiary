import { getDb } from "@/lib/db";

export type Account = {
  id: string;
  name: string;
  institution: string | null;
  account_type: string;
  currency: string;
  status: string;
  opened_at: Date | null;
  initial_cash: string;
  note: string | null;
  /** 記帳付款種類；純股票帳戶為 null */
  pay_kind?: "cash" | "credit_card" | "bank" | "e_wallet" | null;
  is_default_payment?: boolean;
  statement_day?: number | null;
  due_day?: number | null;
  /** 股票交易／資金流下拉是否可選 */
  use_for_stock?: boolean;
  /** 生活記帳是否可選 */
  use_for_ledger?: boolean;
  /** 共用人名稱（如「媽媽」）；null 代表帳戶只屬於我 */
  shared_with?: string | null;
  /** 共用人的期初份額 */
  shared_initial?: string;
};

export type CreateAccountInput = {
  name: string;
  institution?: string;
  account_type?: string;
  currency?: string;
  initial_cash?: number;
  note?: string;
  pay_kind?: "cash" | "credit_card" | "bank" | "e_wallet" | null;
  use_for_stock?: boolean;
  use_for_ledger?: boolean;
  is_default_payment?: boolean;
  statement_day?: number | null;
  due_day?: number | null;
};

const PAY_KINDS = ["cash", "credit_card", "bank", "e_wallet"] as const;
const PAY_KIND_LABEL: Record<(typeof PAY_KINDS)[number], string> = {
  cash: "現金",
  credit_card: "信用卡",
  bank: "銀行",
  e_wallet: "電子錢包",
};

function parsePayKind(value: unknown): (typeof PAY_KINDS)[number] | null {
  if (value == null || value === "") return null;
  if (!PAY_KINDS.includes(value as (typeof PAY_KINDS)[number])) {
    throw new Error("付款方式必須是現金、銀行、信用卡或電子錢包");
  }
  return value as (typeof PAY_KINDS)[number];
}

function parseDay(value: unknown, label: string): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 31) throw new Error(`${label}須為 1 到 31`);
  return n;
}

export async function listAccounts(): Promise<Account[]> {
  const sql = getDb();
  return sql<Account[]>`
    select * from accounts
    order by created_at desc
  `;
}

export async function createAccount(input: CreateAccountInput): Promise<Account> {
  const sql = getDb();
  const name = String(input.name ?? "").trim();
  if (!name) throw new Error("帳戶名稱必填");

  const payKind = parsePayKind(input.pay_kind);
  const useForStock = input.use_for_stock !== false;
  const useForLedger = input.use_for_ledger === true;
  const isDefault = input.is_default_payment === true;
  const statementDay = payKind === "credit_card" ? parseDay(input.statement_day, "結帳日") : null;
  const dueDay = payKind === "credit_card" ? parseDay(input.due_day, "繳費日") : null;
  const accountType =
    String(input.account_type ?? "").trim() ||
    (payKind ? PAY_KIND_LABEL[payKind] : "股票交割戶");

  const insert = async (q: typeof sql) => {
    const [row] = await q<Account[]>`
      insert into accounts (
        name, institution, account_type, currency, initial_cash, note,
        pay_kind, is_default_payment, statement_day, due_day,
        use_for_stock, use_for_ledger
      )
      values (
        ${name},
        ${input.institution ?? null},
        ${accountType},
        ${input.currency ?? "TWD"},
        ${input.initial_cash ?? 0},
        ${input.note ?? null},
        ${payKind},
        ${isDefault},
        ${statementDay},
        ${dueDay},
        ${useForStock},
        ${useForLedger}
      )
      returning *
    `;
    return row;
  };

  // 預設付款全系統只能有一個，先清掉其他再插入
  if (isDefault) {
    return sql.begin(async (tx) => {
      await tx`update accounts set is_default_payment = false, updated_at = now() where is_default_payment`;
      return insert(tx as unknown as typeof sql);
    });
  }
  return insert(sql);
}

/**
 * 我在這個帳戶的現金 = 初始現金 + 資金流 + 交易現金影響 + 生活記帳 − 共用人份額。
 * 沒有共用人的帳戶，共用人份額為 0。
 */
export async function getAccountCash(accountId: string): Promise<number> {
  const sql = getDb();

  const [account] = await sql<{ initial_cash: string; shared_initial: string }[]>`
    select initial_cash, shared_initial from accounts where id = ${accountId}
  `;
  if (!account) return 0;

  const [flows] = await sql<{ net: string | null }[]>`
    select coalesce(sum(
      case
        when flow_type = 'deposit' and to_account_id = ${accountId} then amount
        when flow_type = 'withdrawal' and from_account_id = ${accountId} then -amount
        when flow_type = 'transfer' and to_account_id = ${accountId} then amount
        when flow_type = 'transfer' and from_account_id = ${accountId} then -amount
        else 0
      end
    ), 0) as net
    from cash_flows
  `;

  const [trades] = await sql<{ net: string | null }[]>`
    select coalesce(sum(ta.cash_impact), 0) as net
    from trade_amounts ta
    where ta.account_id = ${accountId}
  `;

  // 生活記帳淨額。view 已排除信用卡（家人代繳，不影響餘額）
  const [ledger] = await sql<{ net: string | null }[]>`
    select coalesce(sum(net), 0) as net
    from ledger_cash_effects
    where account_id = ${accountId}
  `;

  const [shared] = await sql<{ net: string | null }[]>`
    select coalesce(sum(net), 0) as net
    from shared_owner_effects
    where account_id = ${accountId}
  `;

  return (
    Number(account.initial_cash) +
    Number(flows?.net ?? 0) +
    Number(trades?.net ?? 0) +
    Number(ledger?.net ?? 0) -
    (Number(account.shared_initial) + Number(shared?.net ?? 0))
  );
}

export type AccountWithCash = Account & {
  /** 我的部分：計入總資產 */
  cash_balance: number;
  /** 銀行實際餘額（含共用人的錢），對帳用 */
  bank_balance: number;
  /** 共用人的份額；沒有共用人時為 0 */
  shared_balance: number;
};

export async function listAccountsWithCash(): Promise<AccountWithCash[]> {
  const sql = getDb();

  // 資金流與交易淨額合併成單一聚合查詢，避免逐帳戶查詢也少一次往返。
  // 查詢刻意循序執行，理由同 listHoldings。
  const accounts = await listAccounts();
  const nets = await sql<{ account_id: string; net: string }[]>`
    select account_id, sum(net) as net from (
      select to_account_id as account_id, amount as net
      from cash_flows
      where flow_type in ('deposit', 'transfer') and to_account_id is not null
      union all
      select from_account_id as account_id, -amount as net
      from cash_flows
      where flow_type in ('withdrawal', 'transfer') and from_account_id is not null
      union all
      select account_id, coalesce(cash_impact, 0) as net
      from trade_amounts
      union all
      -- 生活記帳對各帳戶的淨額（信用卡不在此 view）
      select account_id, net
      from ledger_cash_effects
      where account_id is not null
    ) t
    group by account_id
  `;

  const netByAccount = new Map<string, number>();
  for (const row of nets) {
    netByAccount.set(row.account_id, (netByAccount.get(row.account_id) ?? 0) + Number(row.net));
  }

  const sharedRows = await sql<{ account_id: string; net: string }[]>`
    select account_id, sum(net) as net
    from shared_owner_effects
    group by account_id
  `;
  const sharedByAccount = new Map(sharedRows.map((row) => [row.account_id, Number(row.net)]));

  return accounts.map((a) => {
    const bank = Number(a.initial_cash) + (netByAccount.get(a.id) ?? 0);
    const shared = Number(a.shared_initial ?? 0) + (sharedByAccount.get(a.id) ?? 0);
    return {
      ...a,
      cash_balance: bank - shared,
      bank_balance: bank,
      shared_balance: shared,
    };
  });
}

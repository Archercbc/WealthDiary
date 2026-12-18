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
};

export type CreateAccountInput = {
  name: string;
  institution?: string;
  account_type: string;
  currency?: string;
  initial_cash?: number;
  note?: string;
};

export async function listAccounts(): Promise<Account[]> {
  const sql = getDb();
  return sql<Account[]>`
    select * from accounts
    order by created_at desc
  `;
}

export async function createAccount(input: CreateAccountInput): Promise<Account> {
  const sql = getDb();
  const [row] = await sql<Account[]>`
    insert into accounts (name, institution, account_type, currency, initial_cash, note)
    values (
      ${input.name},
      ${input.institution ?? null},
      ${input.account_type},
      ${input.currency ?? "TWD"},
      ${input.initial_cash ?? 0},
      ${input.note ?? null}
    )
    returning *
  `;
  return row;
}

/** 帳戶現金 = 初始現金 + 資金流 + 交易現金影響 + 生活記帳 */
export async function getAccountCash(accountId: string): Promise<number> {
  const sql = getDb();

  const [account] = await sql<{ initial_cash: string }[]>`
    select initial_cash from accounts where id = ${accountId}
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

  return (
    Number(account.initial_cash) +
    Number(flows?.net ?? 0) +
    Number(trades?.net ?? 0) +
    Number(ledger?.net ?? 0)
  );
}

export type AccountWithCash = Account & { cash_balance: number };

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

  return accounts.map((a) => ({
    ...a,
    cash_balance: Number(a.initial_cash) + (netByAccount.get(a.id) ?? 0),
  }));
}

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

/** 帳戶現金 = 初始現金 + 資金流 + 交易現金影響 */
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

  return Number(account.initial_cash) + Number(flows?.net ?? 0) + Number(trades?.net ?? 0);
}

export type AccountWithCash = Account & { cash_balance: number };

export async function listAccountsWithCash(): Promise<AccountWithCash[]> {
  const sql = getDb();

  // 一次聚合所有帳戶的資金流與交易淨額，避免逐帳戶查詢。
  // 查詢刻意循序執行，理由同 listHoldings。
  const accounts = await listAccounts();
  const flows = await sql<{ account_id: string; net: string }[]>`
    select account_id, sum(net) as net from (
      select to_account_id as account_id, amount as net
      from cash_flows
      where flow_type in ('deposit', 'transfer') and to_account_id is not null
      union all
      select from_account_id as account_id, -amount as net
      from cash_flows
      where flow_type in ('withdrawal', 'transfer') and from_account_id is not null
    ) t
    group by account_id
  `;
  const trades = await sql<{ account_id: string; net: string }[]>`
    select account_id, coalesce(sum(cash_impact), 0) as net
    from trade_amounts
    group by account_id
  `;

  const netByAccount = new Map<string, number>();
  for (const row of [...flows, ...trades]) {
    netByAccount.set(row.account_id, (netByAccount.get(row.account_id) ?? 0) + Number(row.net));
  }

  return accounts.map((a) => ({
    ...a,
    cash_balance: Number(a.initial_cash) + (netByAccount.get(a.id) ?? 0),
  }));
}

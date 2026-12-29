import { getDb } from "@/lib/db";
import { inferCategory } from "@/lib/ledgerParse";

export type LedgerDirection = "expense" | "income" | "transfer";
export type PayKind = "cash" | "credit_card" | "bank" | "e_wallet";

export type LedgerAccount = {
  id: string;
  name: string;
  pay_kind: PayKind | null;
  is_default_payment: boolean;
  statement_day: number | null;
  due_day: number | null;
  use_for_stock: boolean;
  use_for_ledger: boolean;
  /** 共用人名稱（如「媽媽」）；null 代表帳戶只屬於我 */
  shared_with: string | null;
};

export type LedgerTransaction = {
  id: string;
  title: string | null;
  amount: number;
  direction: LedgerDirection;
  transaction_date: string;
  category: string;
  account_id: string | null;
  account_name: string | null;
  account_pay_kind: PayKind | null;
  to_account_id: string | null;
  to_account_name: string | null;
  memo: string | null;
  tags: string[];
  recurring_rule_id: string | null;
  is_reconciled: boolean;
  /** 轉帳的轉出端從共用人的份額扣（如媽媽從共同戶轉零用錢給我） */
  from_shared_owner: boolean;
  created_at: string;
};

export type LedgerTemplate = {
  id: string;
  name: string;
  amount: number | null;
  direction: "expense" | "income";
  category: string;
  account_id: string | null;
  use_count: number;
  sort_order: number;
};

export type RecurringRule = {
  id: string;
  title: string;
  amount: number;
  direction: "expense" | "income";
  category: string;
  account_id: string | null;
  account_name: string | null;
  day_of_month: number;
  is_active: boolean;
  last_generated_period: string | null;
  note: string | null;
};

export type PendingRecurring = {
  rule: RecurringRule;
  /** 該筆所屬月份的 1 號 */
  period: string;
  /** 考慮大小月後的實際到期日 */
  due_date: string;
};

export type CategoryStat = { category: string; amount: number; avg_prev3: number };

export type LedgerSummary = {
  month: string;
  is_current_month: boolean;
  budget: number;
  /** 本月全部支出：現金加刷卡 */
  spent: number;
  /** 非信用卡支出，含現金錢包 */
  cash_spent: number;
  credit_card_spent: number;
  income: number;
  /** 收入 − 全部支出 */
  balance: number;
  /** 預算 − 全部支出。畫面不再用這個數字。 */
  remaining: number;
  days_left: number;
  daily_allowance: number;
  weekly_allowance: number;
  today_spent: number;
  /** 本月今天以前已花的自付支出（spent − today_spent） */
  spent_before_today: number;
  /**
   * 今天還能花的金額。當月為 max(預算 − 今天以前已花, 0) / 剩餘天數，無條件捨去；
   * 非當月為 0。daily_allowance 仍是「剩餘預算 / 剩餘天數」。
   */
  today_budget: number;
  progress: number;
  categories: CategoryStat[];
  anomalies: CategoryStat[];
  pending_recurring: PendingRecurring[];
};

export type TransactionFilter = {
  month?: string;
  account_id?: string;
  category?: string;
  tag?: string;
  /** 標題或備註模糊搜尋 */
  q?: string;
  direction?: LedgerDirection;
  reconciled?: boolean;
  limit?: number;
};

export type TransactionInput = {
  title?: string | null;
  amount: number;
  direction?: LedgerDirection;
  transaction_date?: string;
  category?: string;
  account_id?: string | null;
  to_account_id?: string | null;
  memo?: string | null;
  tags?: string[];
  template_id?: string;
  /** 只用於轉帳；沒給時，從共用帳戶轉出預設為 true */
  from_shared_owner?: boolean;
};

/** API 用的預期錯誤；路由依 status 回 400／404。 */
export class LedgerHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "LedgerHttpError";
    this.status = status;
  }
}

const PAY_KINDS: PayKind[] = ["cash", "credit_card", "bank", "e_wallet"];
const PAY_KIND_LABEL: Record<PayKind, string> = {
  cash: "現金",
  credit_card: "信用卡",
  bank: "銀行",
  e_wallet: "電子錢包",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * getDb() 與 sql.begin 裡的連線都有 tagged template／array／json，
 * 但型別不相容，這裡收成查詢器使用。
 */
interface AnySql {
  <T extends readonly (object | undefined)[] = AnyRow[]>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T & { count: number }>;
  array(value: readonly unknown[], type?: number): unknown;
  json(value: unknown): unknown;
}

type AnyRow = Record<string, unknown>;

function db(): AnySql {
  return getDb() as unknown as AnySql;
}

/** 把白名單欄位組成 postgres.js 的 update set 片段，避免把使用者的 key 拼進 SQL。 */
function setCols(q: AnySql, obj: Record<string, unknown>, keys: string[]) {
  return (q as unknown as (row: Record<string, unknown>, ...cols: string[]) => unknown)(obj, ...keys);
}

function assertUuid(value: string, label: string): string {
  if (!UUID_RE.test(value)) throw new LedgerHttpError(400, `${label}識別碼格式不正確`);
  return value;
}

function emptyToUuid(value: unknown, label: string): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  return assertUuid(text, label);
}

function assertIsoDate(value: string, label: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new LedgerHttpError(400, `${label}格式須為 YYYY-MM-DD`);
  }
  const [year, month, day] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    throw new LedgerHttpError(400, `${label}不是有效日期`);
  }
}

function assertPayKind(value: unknown): PayKind {
  if (!PAY_KINDS.includes(value as PayKind)) {
    throw new LedgerHttpError(400, "pay_kind 必須是 cash、credit_card、bank 或 e_wallet");
  }
  return value as PayKind;
}

function assertDay(value: unknown, label: string): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 31) throw new LedgerHttpError(400, `${label}須為 1 到 31`);
  return n;
}

function assertBool(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new LedgerHttpError(400, `${label}須為布林值`);
  return value;
}

/** 金額四捨五入到分；必須大於 0。 */
function readAmount(value: unknown, label = "金額"): number {
  if (typeof value === "boolean" || value == null || value === "") {
    throw new LedgerHttpError(400, `${label}必須大於 0`);
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new LedgerHttpError(400, `${label}必須大於 0`);
  return Math.round(n * 100) / 100;
}

function readNonNegative(value: unknown, label: string): number {
  if (typeof value === "boolean" || value == null || value === "") {
    throw new LedgerHttpError(400, `${label}不可為負數`);
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new LedgerHttpError(400, `${label}不可為負數`);
  return Math.round(n * 100) / 100;
}

function optionalText(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function normalizeTags(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new LedgerHttpError(400, "tags 必須是字串陣列");
  const tags: string[] = [];
  for (const item of value) {
    const tag = String(item).trim().replace(/^#/, "");
    if (!tag || tags.includes(tag)) continue;
    tags.push(tag);
  }
  return tags;
}

function assertDirection(value: unknown, allowTransfer: boolean): LedgerDirection {
  if (value === "expense" || value === "income" || (allowTransfer && value === "transfer")) {
    return value;
  }
  throw new LedgerHttpError(
    400,
    allowTransfer ? "方向必須是 expense、income 或 transfer" : "方向必須是 expense 或 income"
  );
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** 台北今天。用 formatToParts，避免語系把日期排成不同順序。 */
function taipeiToday(now = new Date()): { year: number; month: number; day: number; iso: string; monthKey: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const year = pick("year");
  const month = pick("month");
  const day = pick("day");
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return { year, month, day, iso: `${year}-${mm}-${dd}`, monthKey: `${year}-${mm}` };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function shiftMonthStart(year: number, month: number, delta: number): string {
  const dt = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function parseYearMonth(month: string): { year: number; month: number; key: string; start: string; next: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) throw new LedgerHttpError(400, "月份格式須為 YYYY-MM");
  const year = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) throw new LedgerHttpError(400, "月份格式須為 YYYY-MM");
  return {
    year,
    month: m,
    key: `${match[1]}-${match[2]}`,
    start: `${match[1]}-${match[2]}-01`,
    next: shiftMonthStart(year, m, 1),
  };
}

/** 當月 1 號＋扣款日；31 號遇到小月就用該月最後一天。 */
function dueDateOf(period: string, dayOfMonth: number): string {
  const [year, month] = period.split("-").map(Number);
  const day = Math.min(dayOfMonth, daysInMonth(year, month));
  return `${period.slice(0, 7)}-${String(day).padStart(2, "0")}`;
}

/** 資料庫限制違反轉成 400，讓路由不用分辨 Postgres 錯誤碼。 */
async function runDb<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof LedgerHttpError) throw e;
    const code = typeof e === "object" && e && "code" in e ? String((e as { code: unknown }).code) : "";
    if (code === "23503") throw new LedgerHttpError(400, "找不到對應的帳戶或資料");
    if (code === "23505") throw new LedgerHttpError(400, "資料重複，無法寫入");
    if (code === "23514") throw new LedgerHttpError(400, "資料不符合限制");
    if (code === "22P02") throw new LedgerHttpError(400, "識別碼格式不正確");
    throw e;
  }
}

type AccountRow = {
  id: string;
  name: string;
  pay_kind: string | null;
  is_default_payment: boolean;
  statement_day: number | null;
  due_day: number | null;
  use_for_stock: boolean;
  use_for_ledger: boolean;
  shared_with: string | null;
};

function mapAccount(row: AccountRow): LedgerAccount {
  const payKind = PAY_KINDS.includes(row.pay_kind as PayKind) ? (row.pay_kind as PayKind) : null;
  return {
    id: row.id,
    name: row.name,
    pay_kind: payKind,
    is_default_payment: row.is_default_payment === true,
    statement_day: row.statement_day == null ? null : Number(row.statement_day),
    due_day: row.due_day == null ? null : Number(row.due_day),
    use_for_stock: row.use_for_stock === true,
    use_for_ledger: row.use_for_ledger === true,
    shared_with: row.shared_with ?? null,
  };
}

type TxRow = {
  id: string;
  title: string | null;
  amount: number | string;
  direction: LedgerDirection;
  transaction_date: string;
  category: string;
  account_id: string | null;
  account_name: string | null;
  account_pay_kind: string | null;
  to_account_id: string | null;
  to_account_name: string | null;
  memo: string | null;
  tags: string[] | null;
  recurring_rule_id: string | null;
  is_reconciled: boolean;
  from_shared_owner: boolean;
  created_at: string;
};

function mapTx(row: TxRow): LedgerTransaction {
  const payKind = PAY_KINDS.includes(row.account_pay_kind as PayKind)
    ? (row.account_pay_kind as PayKind)
    : null;
  return {
    id: row.id,
    title: row.title,
    amount: Number(row.amount),
    direction: row.direction,
    transaction_date: row.transaction_date,
    category: row.category,
    account_id: row.account_id,
    account_name: row.account_name,
    account_pay_kind: payKind,
    to_account_id: row.to_account_id,
    to_account_name: row.to_account_name,
    memo: row.memo,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    recurring_rule_id: row.recurring_rule_id,
    is_reconciled: row.is_reconciled === true,
    from_shared_owner: row.from_shared_owner === true,
    created_at: row.created_at,
  };
}

function txColumns(q: AnySql) {
  // 日期與時間在 SQL 轉成字串，客戶端元件才吃得到
  return q`
    t.id,
    t.title,
    t.amount::float8 as amount,
    t.direction,
    to_char(t.transaction_date, 'YYYY-MM-DD') as transaction_date,
    t.category,
    t.account_id,
    a.name as account_name,
    a.pay_kind as account_pay_kind,
    t.to_account_id,
    b.name as to_account_name,
    t.memo,
    t.tags,
    t.recurring_rule_id,
    t.is_reconciled,
    t.from_shared_owner,
    to_char(t.created_at at time zone 'Asia/Taipei', 'YYYY-MM-DD"T"HH24:MI:SS') as created_at
  `;
}

function txFrom(q: AnySql) {
  return q`
    from ledger_transactions t
    left join accounts a on a.id = t.account_id
    left join accounts b on b.id = t.to_account_id
  `;
}

async function fetchTransaction(q: AnySql, id: string): Promise<LedgerTransaction | null> {
  const [row] = await q<TxRow[]>`
    select ${txColumns(q)}
    ${txFrom(q)}
    where t.id = ${id}
  `;
  return row ? mapTx(row) : null;
}

type RuleRow = {
  id: string;
  title: string;
  amount: number | string;
  direction: "expense" | "income";
  category: string;
  account_id: string | null;
  account_name: string | null;
  day_of_month: number;
  is_active: boolean;
  last_generated_period: string | null;
  note: string | null;
};

function mapRule(row: RuleRow): RecurringRule {
  return {
    id: row.id,
    title: row.title,
    amount: Number(row.amount),
    direction: row.direction,
    category: row.category,
    account_id: row.account_id,
    account_name: row.account_name,
    day_of_month: Number(row.day_of_month),
    is_active: row.is_active === true,
    last_generated_period: row.last_generated_period,
    note: row.note,
  };
}

function ruleSelect(q: AnySql) {
  return q`
    r.id,
    r.title,
    r.amount::float8 as amount,
    r.direction,
    r.category,
    r.account_id,
    a.name as account_name,
    r.day_of_month,
    r.is_active,
    to_char(r.last_generated_period, 'YYYY-MM-DD') as last_generated_period,
    r.note
  `;
}

async function fetchRule(q: AnySql, id: string): Promise<RecurringRule | null> {
  const [row] = await q<RuleRow[]>`
    select ${ruleSelect(q)}
    from ledger_recurring_rules r
    left join accounts a on a.id = r.account_id
    where r.id = ${id}
  `;
  return row ? mapRule(row) : null;
}

type TemplateRow = {
  id: string;
  name: string;
  amount: number | string | null;
  direction: "expense" | "income";
  category: string;
  account_id: string | null;
  use_count: number;
  sort_order: number;
};

function mapTemplate(row: TemplateRow): LedgerTemplate {
  return {
    id: row.id,
    name: row.name,
    amount: row.amount == null ? null : Number(row.amount),
    direction: row.direction,
    category: row.category,
    account_id: row.account_id,
    use_count: Number(row.use_count),
    sort_order: Number(row.sort_order),
  };
}

/** 預設付款帳戶（都必須已啟用記帳）：明確預設 → 近 60 天最常用 → 最早建立。 */
async function defaultPaymentAccountId(q: AnySql): Promise<string | null> {
  const [preferred] = await q<{ id: string }[]>`
    select id from accounts where is_default_payment and use_for_ledger limit 1
  `;
  if (preferred) return preferred.id;

  const [popular] = await q<{ account_id: string }[]>`
    select t.account_id
    from ledger_transactions t
    join accounts a on a.id = t.account_id
    where t.account_id is not null
      and a.use_for_ledger
      and t.transaction_date >= (timezone('Asia/Taipei', now()))::date - 60
    group by t.account_id
    order by count(*) desc, max(t.transaction_date) desc
    limit 1
  `;
  if (popular) return popular.account_id;

  const [first] = await q<{ id: string }[]>`
    select id from accounts
    where use_for_ledger
    order by created_at asc
    limit 1
  `;
  return first?.id ?? null;
}

export async function listLedgerAccounts(opts?: { ledgerOnly?: boolean }): Promise<LedgerAccount[]> {
  const q = db();
  // ledgerOnly 為 false 時後段為 true，等於不過濾
  const rows = await q<AccountRow[]>`
    select id, name, pay_kind, is_default_payment, statement_day, due_day, use_for_stock, use_for_ledger, shared_with
    from accounts
    where use_for_ledger or ${!opts?.ledgerOnly}
    order by is_default_payment desc, name asc
  `;
  return rows.map(mapAccount);
}

export async function createLedgerAccount(input: {
  name: string;
  pay_kind: PayKind;
  is_default_payment?: boolean;
  statement_day?: number | null;
  due_day?: number | null;
  /** 預設 false：新開的生活帳戶不進股票下拉 */
  use_for_stock?: boolean;
  /** 預設 true */
  use_for_ledger?: boolean;
  initial_cash?: number;
}): Promise<LedgerAccount> {
  const name = String(input?.name ?? "").trim();
  if (!name) throw new LedgerHttpError(400, "帳戶名稱必填");
  const payKind = assertPayKind(input?.pay_kind);
  const isDefault = input?.is_default_payment === true;
  const statementDay = assertDay(input?.statement_day, "結帳日");
  const dueDay = assertDay(input?.due_day, "繳款日");
  const useForStock = input?.use_for_stock === true;
  const useForLedger = input?.use_for_ledger !== false;
  const initialCash = input?.initial_cash == null ? 0 : readNonNegative(input.initial_cash, "初始現金");

  return runDb(async () => {
    const sql = getDb();
    const write = async (q: AnySql) => {
      const [row] = await q<AccountRow[]>`
        insert into accounts (
          name, account_type, currency, initial_cash,
          pay_kind, is_default_payment, statement_day, due_day,
          use_for_stock, use_for_ledger
        ) values (
          ${name}, ${PAY_KIND_LABEL[payKind]}, 'TWD', ${initialCash},
          ${payKind}, ${isDefault}, ${statementDay}, ${dueDay},
          ${useForStock}, ${useForLedger}
        )
        returning id, name, pay_kind, is_default_payment, statement_day, due_day, use_for_stock, use_for_ledger, shared_with
      `;
      if (!row) throw new LedgerHttpError(500, "建立帳戶失敗");
      return mapAccount(row);
    };

    // 全系統只能有一個預設付款方式，先清掉其他再插入
    if (isDefault) {
      return sql.begin(async (tx) => {
        const q = tx as unknown as AnySql;
        await q`update accounts set is_default_payment = false, updated_at = now() where is_default_payment`;
        return write(q);
      });
    }
    return write(db());
  });
}

export async function updateLedgerAccount(
  id: string,
  patch: Partial<Omit<LedgerAccount, "id">>
): Promise<LedgerAccount> {
  assertUuid(id, "帳戶");
  const source = patch ?? {};
  const obj: Record<string, unknown> = {};
  const keys: string[] = [];
  const put = (key: string, value: unknown) => {
    obj[key] = value;
    keys.push(key);
  };

  if ("name" in source) {
    const name = String(source.name ?? "").trim();
    if (!name) throw new LedgerHttpError(400, "帳戶名稱必填");
    put("name", name);
  }
  if ("pay_kind" in source) {
    if (source.pay_kind == null) {
      put("pay_kind", null);
    } else {
      const kind = assertPayKind(source.pay_kind);
      put("pay_kind", kind);
      // 改付款種類時，帳戶類型的中文標籤一起改
      put("account_type", PAY_KIND_LABEL[kind]);
    }
  }
  if ("is_default_payment" in source) put("is_default_payment", assertBool(source.is_default_payment, "預設付款"));
  if ("statement_day" in source) put("statement_day", assertDay(source.statement_day, "結帳日"));
  if ("due_day" in source) put("due_day", assertDay(source.due_day, "繳款日"));
  if ("use_for_stock" in source) put("use_for_stock", assertBool(source.use_for_stock, "用於股票"));
  if ("use_for_ledger" in source) put("use_for_ledger", assertBool(source.use_for_ledger, "用於記帳"));
  if (keys.length === 0) throw new LedgerHttpError(400, "沒有可更新的欄位");

  return runDb(async () => {
    const apply = async (q: AnySql) => {
      const [row] = await q<AccountRow[]>`
        update accounts
        set ${setCols(q, obj, keys)}, updated_at = now()
        where id = ${id}
        returning id, name, pay_kind, is_default_payment, statement_day, due_day, use_for_stock, use_for_ledger, shared_with
      `;
      if (!row) throw new LedgerHttpError(404, "找不到帳戶");
      return mapAccount(row);
    };

    if (source.is_default_payment === true) {
      const sql = getDb();
      return sql.begin(async (tx) => {
        const q = tx as unknown as AnySql;
        await q`
          update accounts
          set is_default_payment = false, updated_at = now()
          where is_default_payment and id <> ${id}
        `;
        return apply(q);
      });
    }
    return apply(db());
  });
}

export async function getDefaultPaymentAccountId(): Promise<string | null> {
  return defaultPaymentAccountId(db());
}

export async function listLedgerTransactions(filter?: TransactionFilter): Promise<LedgerTransaction[]> {
  const q = db();
  const month = filter?.month?.trim();
  const monthRange = month ? parseYearMonth(month) : null;
  const accountId = filter?.account_id?.trim();
  if (accountId) assertUuid(accountId, "帳戶");
  const category = filter?.category?.trim();
  const tag = filter?.tag?.trim();
  const keyword = filter?.q?.trim();
  let direction: LedgerDirection | undefined;
  if (filter?.direction) direction = assertDirection(filter.direction, true);

  let limitSql = q``;
  if (filter?.limit != null) {
    if (!Number.isInteger(filter.limit) || filter.limit < 1) {
      throw new LedgerHttpError(400, "limit 必須是正整數");
    }
    limitSql = q`limit ${filter.limit}`;
  }

  // % 與 _ 不當成萬用字元，只做子字串比對
  const like = keyword ? `%${keyword.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")}%` : null;

  const rows = await q<TxRow[]>`
    select ${txColumns(q)}
    ${txFrom(q)}
    where true
      ${monthRange ? q`and t.transaction_date >= ${monthRange.start} and t.transaction_date < ${monthRange.next}` : q``}
      ${accountId ? q`and (t.account_id = ${accountId} or t.to_account_id = ${accountId})` : q``}
      ${category ? q`and t.category = ${category}` : q``}
      ${tag ? q`and ${tag} = any(t.tags)` : q``}
      ${like ? q`and (coalesce(t.title, '') ilike ${like} escape '\\' or coalesce(t.memo, '') ilike ${like} escape '\\')` : q``}
      ${direction ? q`and t.direction = ${direction}` : q``}
      ${filter?.reconciled !== undefined ? q`and t.is_reconciled = ${filter.reconciled}` : q``}
    order by t.transaction_date desc, t.created_at desc
    ${limitSql}
  `;
  return rows.map(mapTx);
}

/** 記帳交易只能掛在已啟用記帳的帳戶上。 */
async function assertLedgerAccount(id: string): Promise<{ shared_with: string | null }> {
  const [row] = await db()<{ use_for_ledger: boolean; shared_with: string | null }[]>`
    select use_for_ledger, shared_with from accounts where id = ${id}
  `;
  if (!row) throw new LedgerHttpError(400, "找不到這個帳戶");
  if (row.use_for_ledger !== true) throw new LedgerHttpError(400, "此帳戶尚未啟用記帳，請先到「現金帳戶」開啟");
  return { shared_with: row.shared_with ?? null };
}

/** 從共用人份額轉出只適用於轉帳，且轉出帳戶必須有共用人。沒指定時，從共用帳戶轉出預設為 true。 */
function resolveFromSharedOwner(
  value: unknown,
  direction: LedgerDirection,
  accountSharedWith: string | null
): boolean {
  if (value === undefined || value === null) return direction === "transfer" && accountSharedWith != null;
  const flag = assertBool(value, "從共用人份額轉出");
  if (!flag) return false;
  if (direction !== "transfer") throw new LedgerHttpError(400, "只有轉帳可以從共用人的份額轉出");
  if (accountSharedWith == null) throw new LedgerHttpError(400, "轉出帳戶沒有設定共用人");
  return true;
}

export async function createLedgerTransaction(input: TransactionInput): Promise<LedgerTransaction> {
  const amount = readAmount(input?.amount);
  const direction = assertDirection(input?.direction ?? "expense", true);
  const rawDate = input?.transaction_date;
  const transactionDate = rawDate == null || String(rawDate).trim() === "" ? taipeiToday().iso : String(rawDate).trim();
  assertIsoDate(transactionDate, "日期");

  let accountId = emptyToUuid(input?.account_id, "帳戶");
  let accountSharedWith: string | null = null;
  if (accountId) {
    accountSharedWith = (await assertLedgerAccount(accountId)).shared_with;
  } else {
    accountId = await getDefaultPaymentAccountId();
    // 沒有指定帳戶、也沒有任何記帳帳戶可當預設時，不寫入 account_id 為 null 的交易
    if (!accountId) throw new LedgerHttpError(400, "請先在「設定」建立或啟用一個記帳付款帳戶");
    accountSharedWith = (await assertLedgerAccount(accountId)).shared_with;
  }
  const toAccountId = emptyToUuid(input?.to_account_id, "轉入帳戶");
  if (toAccountId) await assertLedgerAccount(toAccountId);
  if (direction === "transfer") {
    if (!accountId || !toAccountId) throw new LedgerHttpError(400, "轉帳需要轉出與轉入帳戶");
    if (accountId === toAccountId) throw new LedgerHttpError(400, "轉出與轉入帳戶不能相同");
  }
  const fromSharedOwner = resolveFromSharedOwner(input?.from_shared_owner, direction, accountSharedWith);

  const title = optionalText(input?.title);
  const category = input?.category?.trim() || inferCategory(title ?? "");
  const memo = optionalText(input?.memo);
  const tags = input?.tags === undefined ? [] : normalizeTags(input.tags);
  const templateId = input?.template_id?.trim() || null;
  if (templateId) assertUuid(templateId, "模板");

  return runDb(async () => {
    const sql = getDb();
    const id = await sql.begin(async (tx) => {
      const q = tx as unknown as AnySql;
      const [row] = await q<{ id: string }[]>`
        insert into ledger_transactions (
          title, amount, direction, transaction_date, category,
          account_id, to_account_id, memo, tags, from_shared_owner, source
        ) values (
          ${title}, ${amount}, ${direction}, ${transactionDate}, ${category},
          ${accountId}, ${toAccountId}, ${memo}, ${q.array(tags, 25)}::text[], ${fromSharedOwner}, 'manual'
        )
        returning id
      `;
      if (templateId) {
        const updated = await q`
          update ledger_templates set use_count = use_count + 1 where id = ${templateId}
        `;
        if (updated.count === 0) throw new LedgerHttpError(404, "找不到模板");
      }
      return row.id;
    });
    const created = await fetchTransaction(db(), id);
    if (!created) throw new LedgerHttpError(500, "寫入後讀取失敗");
    return created;
  });
}

export async function updateLedgerTransaction(
  id: string,
  patch: Partial<TransactionInput> & { is_reconciled?: boolean }
): Promise<LedgerTransaction> {
  assertUuid(id, "交易");
  const current = await fetchTransaction(db(), id);
  if (!current) throw new LedgerHttpError(404, "找不到交易");

  const obj: Record<string, unknown> = {};
  const keys: string[] = [];
  const put = (key: string, value: unknown) => {
    obj[key] = value;
    keys.push(key);
  };
  let tags: string[] | undefined;

  if (patch.title !== undefined) put("title", optionalText(patch.title));
  if (patch.amount !== undefined) put("amount", readAmount(patch.amount));
  if (patch.direction !== undefined) put("direction", assertDirection(patch.direction, true));
  if (patch.transaction_date !== undefined) {
    const date = String(patch.transaction_date ?? "").trim();
    assertIsoDate(date, "日期");
    put("transaction_date", date);
  }
  if (patch.category !== undefined) {
    const category = String(patch.category ?? "").trim();
    if (!category) throw new LedgerHttpError(400, "分類必填");
    put("category", category);
  }
  if (patch.account_id !== undefined) put("account_id", emptyToUuid(patch.account_id, "帳戶"));
  if (patch.to_account_id !== undefined) put("to_account_id", emptyToUuid(patch.to_account_id, "轉入帳戶"));
  if (patch.memo !== undefined) put("memo", optionalText(patch.memo));
  if (patch.tags !== undefined) tags = normalizeTags(patch.tags);
  if (patch.is_reconciled !== undefined) put("is_reconciled", assertBool(patch.is_reconciled, "對帳狀態"));
  if (patch.from_shared_owner !== undefined) put("from_shared_owner", assertBool(patch.from_shared_owner, "從共用人份額轉出"));
  if (keys.length === 0 && tags === undefined) throw new LedgerHttpError(400, "沒有可更新的欄位");

  const direction = (patch.direction ?? current.direction) as LedgerDirection;
  const accountId = patch.account_id !== undefined ? emptyToUuid(patch.account_id, "帳戶") : current.account_id;
  const toAccountId = patch.to_account_id !== undefined ? emptyToUuid(patch.to_account_id, "轉入帳戶") : current.to_account_id;
  if (direction === "transfer") {
    if (!accountId || !toAccountId) throw new LedgerHttpError(400, "轉帳需要轉出與轉入帳戶");
    if (accountId === toAccountId) throw new LedgerHttpError(400, "轉出與轉入帳戶不能相同");
  }
  // 改成非轉帳或換成沒有共用人的帳戶時，自動取消「從共用人份額轉出」
  const wantShared = patch.from_shared_owner ?? current.from_shared_owner;
  if (wantShared) {
    const sharedWith = accountId ? (await assertLedgerAccount(accountId)).shared_with : null;
    const ok = direction === "transfer" && sharedWith != null;
    if (!ok && patch.from_shared_owner === true) {
      throw new LedgerHttpError(400, "只有從共用帳戶轉出的轉帳，才能從共用人的份額扣");
    }
    if (!ok) put("from_shared_owner", false);
  }

  return runDb(async () => {
    const q = db();
    // set 片段必須跟 update 寫在同一句，postgres.js 才會把它編成 col = $1
    const updated =
      keys.length > 0 && tags !== undefined
        ? await q`
            update ledger_transactions
            set ${setCols(q, obj, keys)}, tags = ${q.array(tags, 25)}::text[], updated_at = now()
            where id = ${id}
          `
        : keys.length > 0
          ? await q`
              update ledger_transactions
              set ${setCols(q, obj, keys)}, updated_at = now()
              where id = ${id}
            `
          : await q`
              update ledger_transactions
              set tags = ${q.array(tags ?? [], 25)}::text[], updated_at = now()
              where id = ${id}
            `;
    if (updated.count === 0) throw new LedgerHttpError(404, "找不到交易");
    const row = await fetchTransaction(q, id);
    if (!row) throw new LedgerHttpError(404, "找不到交易");
    return row;
  });
}

export async function deleteLedgerTransaction(id: string): Promise<void> {
  assertUuid(id, "交易");
  await runDb(async () => {
    const result = await db()`delete from ledger_transactions where id = ${id}`;
    if (result.count === 0) throw new LedgerHttpError(404, "找不到交易");
  });
}

export async function setReconciled(ids: string[], value: boolean): Promise<number> {
  if (!Array.isArray(ids)) throw new LedgerHttpError(400, "ids 必須是陣列");
  if (typeof value !== "boolean") throw new LedgerHttpError(400, "is_reconciled 須為布林值");
  const clean = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))];
  if (clean.length === 0) return 0;
  for (const id of clean) assertUuid(id, "交易");

  return runDb(async () => {
    const q = db();
    // 用文字比對，避免 uuid[] 參數在 pooler 上轉型失敗
    const result = await q`
      update ledger_transactions
      set is_reconciled = ${value}, updated_at = now()
      where id::text = any(${q.array(clean, 25)}::text[])
    `;
    return result.count;
  });
}

export async function listTemplates(): Promise<LedgerTemplate[]> {
  const q = db();
  const rows = await q<TemplateRow[]>`
    select id, name, amount::float8 as amount, direction, category, account_id, use_count, sort_order
    from ledger_templates
    order by sort_order asc, created_at asc
  `;
  return rows.map(mapTemplate);
}

export async function createTemplate(
  input: Omit<LedgerTemplate, "id" | "use_count" | "sort_order"> & { sort_order?: number }
): Promise<LedgerTemplate> {
  const name = String(input?.name ?? "").trim();
  if (!name) throw new LedgerHttpError(400, "模板名稱必填");
  const direction = assertDirection(input?.direction ?? "expense", false);
  const category = String(input?.category ?? "").trim() || "其他";
  const amount = input?.amount == null ? null : readAmount(input.amount);
  const accountId = emptyToUuid(input?.account_id, "帳戶");
  const explicitOrder = input?.sort_order != null;
  const sortOrder = explicitOrder ? Number(input.sort_order) : null;
  if (explicitOrder && !Number.isInteger(sortOrder)) throw new LedgerHttpError(400, "sort_order 必須是整數");

  return runDb(async () => {
    const q = db();
    // 沒指定順序就排到最後，避免新模板插到最前面
    const [row] = explicitOrder
      ? await q<TemplateRow[]>`
          insert into ledger_templates (name, amount, direction, category, account_id, sort_order)
          values (${name}, ${amount}, ${direction}, ${category}, ${accountId}, ${sortOrder})
          returning id, name, amount::float8 as amount, direction, category, account_id, use_count, sort_order
        `
      : await q<TemplateRow[]>`
          insert into ledger_templates (name, amount, direction, category, account_id, sort_order)
          select ${name}, ${amount}, ${direction}, ${category}, ${accountId}, coalesce(max(sort_order), 0) + 1
          from ledger_templates
          returning id, name, amount::float8 as amount, direction, category, account_id, use_count, sort_order
        `;
    return mapTemplate(row);
  });
}

/** 依傳入順序重排模板。sort_order 用陣列索引，使用次數不影響位置。 */
export async function reorderTemplates(ids: string[]): Promise<void> {
  if (!Array.isArray(ids)) throw new LedgerHttpError(400, "ids 必須是陣列");
  const clean = ids.map((id) => String(id).trim()).filter(Boolean);
  if (clean.length === 0) throw new LedgerHttpError(400, "請提供模板順序");
  if (new Set(clean).size !== clean.length) throw new LedgerHttpError(400, "模板順序有重複");
  for (const id of clean) assertUuid(id, "模板");

  await runDb(async () => {
    const sql = getDb();
    await sql.begin(async (tx) => {
      const q = tx as unknown as AnySql;
      for (let index = 0; index < clean.length; index++) {
        const updated = await q`
          update ledger_templates set sort_order = ${index} where id = ${clean[index]}
        `;
        if (updated.count === 0) throw new LedgerHttpError(404, "找不到模板");
      }
    });
  });
}

export async function updateTemplate(id: string, patch: Partial<Omit<LedgerTemplate, "id">>): Promise<LedgerTemplate> {
  assertUuid(id, "模板");
  const obj: Record<string, unknown> = {};
  const keys: string[] = [];
  const put = (key: string, value: unknown) => {
    obj[key] = value;
    keys.push(key);
  };
  if (patch.name !== undefined) {
    const name = String(patch.name ?? "").trim();
    if (!name) throw new LedgerHttpError(400, "模板名稱必填");
    put("name", name);
  }
  if (patch.amount !== undefined) put("amount", patch.amount == null ? null : readAmount(patch.amount));
  if (patch.direction !== undefined) put("direction", assertDirection(patch.direction, false));
  if (patch.category !== undefined) {
    const category = String(patch.category ?? "").trim();
    if (!category) throw new LedgerHttpError(400, "分類必填");
    put("category", category);
  }
  if (patch.account_id !== undefined) put("account_id", emptyToUuid(patch.account_id, "帳戶"));
  if (patch.use_count !== undefined) {
    const n = Number(patch.use_count);
    if (!Number.isInteger(n) || n < 0) throw new LedgerHttpError(400, "use_count 必須是非負整數");
    put("use_count", n);
  }
  if (patch.sort_order !== undefined) {
    const n = Number(patch.sort_order);
    if (!Number.isInteger(n)) throw new LedgerHttpError(400, "sort_order 必須是整數");
    put("sort_order", n);
  }
  if (keys.length === 0) throw new LedgerHttpError(400, "沒有可更新的欄位");

  return runDb(async () => {
    const q = db();
    const [row] = await q<TemplateRow[]>`
      update ledger_templates
      set ${setCols(q, obj, keys)}
      where id = ${id}
      returning id, name, amount::float8 as amount, direction, category, account_id, use_count, sort_order
    `;
    if (!row) throw new LedgerHttpError(404, "找不到模板");
    return mapTemplate(row);
  });
}

export async function deleteTemplate(id: string): Promise<void> {
  assertUuid(id, "模板");
  await runDb(async () => {
    const result = await db()`delete from ledger_templates where id = ${id}`;
    if (result.count === 0) throw new LedgerHttpError(404, "找不到模板");
  });
}

export async function getMonthlyBudget(): Promise<number> {
  const q = db();
  const [row] = await q<{ value: unknown }[]>`
    select value from ledger_settings where key = 'monthly_budget'
  `;
  const n = Number(row?.value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function setMonthlyBudget(amount: number): Promise<number> {
  const value = readNonNegative(amount, "每月預算");
  return runDb(async () => {
    const q = db();
    await q`
      insert into ledger_settings (key, value, updated_at)
      values ('monthly_budget', ${q.json(value)}, now())
      on conflict (key) do update
      set value = excluded.value, updated_at = now()
    `;
    return value;
  });
}

export async function listRecurringRules(): Promise<RecurringRule[]> {
  const q = db();
  const rows = await q<RuleRow[]>`
    select ${ruleSelect(q)}
    from ledger_recurring_rules r
    left join accounts a on a.id = r.account_id
    order by r.is_active desc, r.day_of_month asc, r.title asc
  `;
  return rows.map(mapRule);
}

export async function createRecurringRule(
  input: Omit<RecurringRule, "id" | "account_name" | "last_generated_period">
): Promise<RecurringRule> {
  const title = String(input?.title ?? "").trim();
  if (!title) throw new LedgerHttpError(400, "標題必填");
  const amount = readAmount(input?.amount);
  const direction = assertDirection(input?.direction ?? "expense", false);
  const category = String(input?.category ?? "").trim() || "固定支出";
  const accountId = emptyToUuid(input?.account_id, "帳戶");
  const day = assertDay(input?.day_of_month, "每月幾號");
  if (day == null) throw new LedgerHttpError(400, "每月幾號必填");
  const isActive = input?.is_active !== false;
  const note = optionalText(input?.note);

  return runDb(async () => {
    const q = db();
    const [row] = await q<{ id: string }[]>`
      insert into ledger_recurring_rules (
        title, amount, direction, category, account_id, frequency, day_of_month, is_active, note
      ) values (
        ${title}, ${amount}, ${direction}, ${category}, ${accountId}, 'monthly', ${day}, ${isActive}, ${note}
      )
      returning id
    `;
    const created = await fetchRule(db(), row.id);
    if (!created) throw new LedgerHttpError(500, "寫入後讀取失敗");
    return created;
  });
}

export async function updateRecurringRule(
  id: string,
  patch: Partial<Omit<RecurringRule, "id" | "account_name">>
): Promise<RecurringRule> {
  assertUuid(id, "固定收支");
  const obj: Record<string, unknown> = {};
  const keys: string[] = [];
  const put = (key: string, value: unknown) => {
    obj[key] = value;
    keys.push(key);
  };

  if (patch.title !== undefined) {
    const title = String(patch.title ?? "").trim();
    if (!title) throw new LedgerHttpError(400, "標題必填");
    put("title", title);
  }
  if (patch.amount !== undefined) put("amount", readAmount(patch.amount));
  if (patch.direction !== undefined) put("direction", assertDirection(patch.direction, false));
  if (patch.category !== undefined) {
    const category = String(patch.category ?? "").trim();
    if (!category) throw new LedgerHttpError(400, "分類必填");
    put("category", category);
  }
  if (patch.account_id !== undefined) put("account_id", emptyToUuid(patch.account_id, "帳戶"));
  if (patch.day_of_month !== undefined) {
    const day = assertDay(patch.day_of_month, "每月幾號");
    if (day == null) throw new LedgerHttpError(400, "每月幾號必填");
    put("day_of_month", day);
  }
  if (patch.is_active !== undefined) put("is_active", assertBool(patch.is_active, "啟用狀態"));
  if (patch.last_generated_period !== undefined) {
    if (patch.last_generated_period == null || patch.last_generated_period === "") {
      put("last_generated_period", null);
    } else {
      const period = String(patch.last_generated_period).trim();
      if (!/^\d{4}-\d{2}-01$/.test(period)) throw new LedgerHttpError(400, "last_generated_period 須為 YYYY-MM-01");
      assertIsoDate(period, "週期");
      put("last_generated_period", period);
    }
  }
  if (patch.note !== undefined) put("note", optionalText(patch.note));
  if (keys.length === 0) throw new LedgerHttpError(400, "沒有可更新的欄位");

  return runDb(async () => {
    const q = db();
    const updated = await q`
      update ledger_recurring_rules
      set ${setCols(q, obj, keys)}, updated_at = now()
      where id = ${id}
    `;
    if (updated.count === 0) throw new LedgerHttpError(404, "找不到固定收支");
    const row = await fetchRule(q, id);
    if (!row) throw new LedgerHttpError(404, "找不到固定收支");
    return row;
  });
}

export async function deleteRecurringRule(id: string): Promise<void> {
  assertUuid(id, "固定收支");
  await runDb(async () => {
    const result = await db()`delete from ledger_recurring_rules where id = ${id}`;
    if (result.count === 0) throw new LedgerHttpError(404, "找不到固定收支");
  });
}

export async function listPendingRecurring(): Promise<PendingRecurring[]> {
  const today = taipeiToday();
  const period = `${today.monthKey}-01`;
  const q = db();
  // 本月尚未產生，且到期日已到（含今天）才算待確認
  const rows = await q<RuleRow[]>`
    select ${ruleSelect(q)}
    from ledger_recurring_rules r
    left join accounts a on a.id = r.account_id
    where r.is_active
      and (r.last_generated_period is null or r.last_generated_period < ${period}::date)
    order by r.day_of_month asc, r.title asc
  `;

  const pending: PendingRecurring[] = [];
  for (const row of rows) {
    const rule = mapRule(row);
    const due = dueDateOf(period, rule.day_of_month);
    if (due <= today.iso) pending.push({ rule, period, due_date: due });
  }
  return pending;
}

/**
 * 確認或略過某個月的固定收支。
 * 入帳用 on conflict do nothing，同一規則同一個月不會有兩筆。
 * 回傳 null 代表略過，或這次沒有產生新列但仍視為成功的略過。
 */
export async function confirmRecurring(
  ruleId: string,
  period: string,
  action: "post" | "skip",
  amount?: number
): Promise<LedgerTransaction | null> {
  assertUuid(ruleId, "固定收支");
  if (!/^\d{4}-\d{2}-01$/.test(period)) throw new LedgerHttpError(400, "period 須為 YYYY-MM-01");
  assertIsoDate(period, "週期");
  if (action !== "post" && action !== "skip") throw new LedgerHttpError(400, "action 須為 post 或 skip");
  const override = amount == null ? null : readAmount(amount);

  return runDb(async () => {
    const sql = getDb();
    return sql.begin(async (tx) => {
      const q = tx as unknown as AnySql;
      const [locked] = await q<{
        id: string;
        title: string;
        amount: number | string;
        direction: "expense" | "income";
        category: string;
        account_id: string | null;
        day_of_month: number;
        note: string | null;
      }[]>`
        select id, title, amount::float8 as amount, direction, category, account_id, day_of_month, note
        from ledger_recurring_rules
        where id = ${ruleId}
        for update
      `;
      if (!locked) throw new LedgerHttpError(404, "找不到固定收支");

      // 不把已產生的較新月份退回去，避免那個月又變成待確認
      await q`
        update ledger_recurring_rules
        set last_generated_period = greatest(
              coalesce(last_generated_period, ${period}::date),
              ${period}::date
            ),
            updated_at = now()
        where id = ${ruleId}
      `;

      if (action === "skip") return null;

      const accountId = locked.account_id ?? (await defaultPaymentAccountId(q));
      const due = dueDateOf(period, Number(locked.day_of_month));
      const postedAmount = override ?? Number(locked.amount);
      const inserted = await q<{ id: string }[]>`
        insert into ledger_transactions (
          title, amount, direction, transaction_date, category,
          account_id, memo, tags, recurring_rule_id, recurring_period, source
        ) values (
          ${locked.title},
          ${postedAmount},
          ${locked.direction},
          ${due},
          ${locked.category},
          ${accountId},
          ${locked.note},
          ${q.array(["固定"], 25)}::text[],
          ${ruleId},
          ${period},
          'recurring'
        )
        on conflict (recurring_rule_id, recurring_period) do nothing
        returning id
      `;

      let txId = inserted[0]?.id ?? null;
      if (!txId) {
        const [existing] = await q<{ id: string }[]>`
          select id from ledger_transactions
          where recurring_rule_id = ${ruleId} and recurring_period = ${period}::date
        `;
        txId = existing?.id ?? null;
      }
      if (!txId) throw new LedgerHttpError(500, "入帳後找不到交易");
      const row = await fetchTransaction(q, txId);
      if (!row) throw new LedgerHttpError(500, "入帳後找不到交易");
      return row;
    });
  });
}

export async function getLedgerSummary(month?: string): Promise<LedgerSummary> {
  const today = taipeiToday();
  const target = parseYearMonth(month?.trim() || today.monthKey);
  const prev3 = shiftMonthStart(target.year, target.month, -3);
  const isCurrent = target.key === today.monthKey;
  const dim = daysInMonth(target.year, target.month);
  // 過去月份剩餘 0 天；未來月份用整月天數；當月含今天
  const daysLeft = target.key < today.monthKey ? 0 : target.key > today.monthKey ? dim : dim - today.day + 1;

  const budget = await getMonthlyBudget();
  const q = db();
  const [agg] = await q<{
    spent: number | string;
    cash_spent: number | string;
    credit_card_spent: number | string;
    income: number | string;
    today_spent: number | string;
  }[]>`
    select
      coalesce(sum(t.amount) filter (
        where t.direction = 'expense'
      ), 0)::float8 as spent,
      coalesce(sum(t.amount) filter (
        where t.direction = 'expense' and coalesce(a.pay_kind, '') <> 'credit_card'
      ), 0)::float8 as cash_spent,
      coalesce(sum(t.amount) filter (
        where t.direction = 'expense' and a.pay_kind = 'credit_card'
      ), 0)::float8 as credit_card_spent,
      -- 共用人（如媽媽）從共同戶轉給我的錢，對我來說是收入
      coalesce(sum(t.amount) filter (
        where t.direction = 'income' or (t.direction = 'transfer' and t.from_shared_owner)
      ), 0)::float8 as income,
      coalesce(sum(t.amount) filter (
        where t.direction = 'expense'
          and coalesce(a.pay_kind, '') <> 'credit_card'
          and t.transaction_date = ${today.iso}::date
      ), 0)::float8 as today_spent
    from ledger_transactions t
    left join accounts a on a.id = t.account_id
    where t.transaction_date >= ${target.start}::date
      and t.transaction_date < ${target.next}::date
  `;

  // 分類含信用卡；前三個月平均固定除以 3（沒有資料的月份算 0）
  const categoryRows = await q<{ category: string; amount: number | string; avg_prev3: number | string }[]>`
    select
      category,
      coalesce(sum(amount) filter (
        where transaction_date >= ${target.start}::date and transaction_date < ${target.next}::date
      ), 0)::float8 as amount,
      (coalesce(sum(amount) filter (
        where transaction_date >= ${prev3}::date and transaction_date < ${target.start}::date
      ), 0) / 3.0)::float8 as avg_prev3
    from ledger_transactions
    where direction = 'expense'
      and transaction_date >= ${prev3}::date
      and transaction_date < ${target.next}::date
    group by category
    having coalesce(sum(amount) filter (
      where transaction_date >= ${target.start}::date and transaction_date < ${target.next}::date
    ), 0) > 0
    order by amount desc, category asc
  `;

  const categories: CategoryStat[] = categoryRows.map((row) => ({
    category: row.category,
    amount: round2(Number(row.amount)),
    avg_prev3: round2(Number(row.avg_prev3)),
  }));
  const anomalies = categories.filter(
    (row) => row.avg_prev3 > 0 && row.amount > row.avg_prev3 * 1.3 && row.amount - row.avg_prev3 >= 500
  );
  const pending = isCurrent ? await listPendingRecurring() : [];

  const spent = round2(Number(agg?.spent ?? 0));
  const cashSpent = round2(Number(agg?.cash_spent ?? 0));
  const todaySpent = round2(Number(agg?.today_spent ?? 0));
  const spentBeforeToday = round2(spent - todaySpent);
  const income = round2(Number(agg?.income ?? 0));
  const remaining = round2(budget - spent);
  const pool = Math.max(remaining, 0);
  const dailyRaw = daysLeft === 0 ? 0 : pool / daysLeft;
  // 今天的額度用「預算扣掉今天以前已花」，再平均到含今天的剩餘天數，無條件捨去
  const todayBudget =
    !isCurrent || daysLeft <= 0 ? 0 : Math.floor(Math.max(budget - spentBeforeToday, 0) / daysLeft);

  return {
    month: target.key,
    is_current_month: isCurrent,
    budget,
    spent,
    cash_spent: cashSpent,
    credit_card_spent: round2(Number(agg?.credit_card_spent ?? 0)),
    income,
    balance: round2(income - spent),
    remaining,
    days_left: daysLeft,
    daily_allowance: round2(dailyRaw),
    weekly_allowance: round2(Math.min(dailyRaw * 7, pool)),
    today_spent: todaySpent,
    spent_before_today: spentBeforeToday,
    today_budget: todayBudget,
    progress: budget <= 0 ? 0 : Math.round((spent / budget) * 1e6) / 1e6,
    categories,
    anomalies,
    pending_recurring: pending,
  };
}

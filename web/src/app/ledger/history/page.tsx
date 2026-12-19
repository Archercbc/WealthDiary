import { listLedgerAccounts, listLedgerTransactions, type LedgerTransaction, type TransactionFilter } from "@/services/ledger";
import { HistoryFilters } from "@/components/ledger/HistoryFilters";
import { RecentList } from "@/components/ledger/RecentList";
import { formatTwd } from "@/lib/money";

export const dynamic = "force-dynamic";

export const metadata = { title: "明細與對帳" };

function taipeiMonth() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
}

function isMonth(value: string | undefined): value is string {
  return !!value && /^\d{4}-\d{2}$/.test(value);
}

function recentMonths(end: string, count = 18) {
  const [year, month] = end.split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const dt = new Date(Date.UTC(year, month - 1 - i, 1));
    out.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

function totals(rows: LedgerTransaction[]) {
  let spent = 0;
  let card = 0;
  let income = 0;
  let transfers = 0;
  let open = 0;
  for (const tx of rows) {
    if (!tx.is_reconciled) open += 1;
    if (tx.direction === "income") income += tx.amount;
    else if (tx.direction === "transfer") transfers += 1;
    else if (tx.account_pay_kind === "credit_card") card += tx.amount;
    else spent += tx.amount;
  }
  return { spent, card, income, transfers, open };
}

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    month?: string;
    account_id?: string;
    category?: string;
    tag?: string;
    q?: string;
    reconciled?: string;
  }>;
}) {
  const sp = await searchParams;
  const current = taipeiMonth();
  const allMonths = sp.month === "all";
  const month = allMonths ? undefined : isMonth(sp.month) ? sp.month : current;
  const monthValue = month ?? "all";
  const unreconciled = sp.reconciled === "false";

  const filter: TransactionFilter = {
    month,
    account_id: sp.account_id || undefined,
    category: sp.category || undefined,
    tag: sp.tag || undefined,
    q: sp.q || undefined,
    reconciled: unreconciled ? false : undefined,
  };

  try {
    // 循序查詢：交易模式 pooler 不支援 postgres.js pipeline
    const transactions = await listLedgerTransactions(filter);
    const accounts = await listLedgerAccounts({ ledgerOnly: false });
    const sum = totals(transactions);
    const months = recentMonths(current);
    if (month && !months.includes(month)) months.push(month);

    return (
      <div className="min-w-0 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">明細與對帳</h1>
            <div className="mt-1 text-sm text-slate-500">依月份查看紀錄，勾選後標記已對帳</div>
          </div>
          <div className="text-sm font-bold text-slate-500">
            {transactions.length} 筆
            {sum.open > 0 ? ` · 未對帳 ${sum.open}` : ""}
          </div>
        </div>

        <HistoryFilters
          key={`${monthValue}|${sp.account_id ?? ""}|${sp.category ?? ""}|${sp.tag ?? ""}|${sp.q ?? ""}|${unreconciled}`}
          month={monthValue}
          accountId={sp.account_id ?? ""}
          category={sp.category ?? ""}
          tag={sp.tag ?? ""}
          q={sp.q ?? ""}
          unreconciled={unreconciled}
          accounts={accounts.map((account) => ({ id: account.id, name: account.name }))}
          months={months}
        />

        <div className="flex max-w-full gap-3 overflow-x-auto text-sm font-bold text-slate-600">
          <span className="shrink-0 tabular-nums">自付 {formatTwd(sum.spent)}</span>
          <span className="shrink-0 tabular-nums">刷卡 {formatTwd(sum.card)}</span>
          <span className="shrink-0 tabular-nums text-teal-800">收入 {formatTwd(sum.income)}</span>
          <span className="shrink-0 tabular-nums">未對帳 {sum.open}</span>
          {sum.transfers > 0 ? <span className="shrink-0">{sum.transfers} 筆轉帳</span> : null}
        </div>

        <RecentList transactions={transactions} accounts={accounts} variant="history" heading="明細" />
      </div>
    );
  } catch (e) {
    const error = e instanceof Error ? e.message : "讀取失敗";
    return (
      <div className="space-y-4">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">明細與對帳</h1>
        <div className="text-amber-700">{error}</div>
      </div>
    );
  }
}

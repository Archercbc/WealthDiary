import { getDefaultPaymentAccountId, getLedgerSummary, listLedgerAccounts, listLedgerTransactions, listTemplates } from "@/services/ledger";
import { BudgetGauge, CategoryBreakdown } from "@/components/ledger/BudgetGauge";
import { QuickEntry } from "@/components/ledger/QuickEntry";
import { RecentList } from "@/components/ledger/RecentList";
import { LedgerAlerts } from "@/components/ledger/LedgerAlerts";

export const dynamic = "force-dynamic";

export const metadata = { title: "記帳" };

function taipeiToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export default async function LedgerPage() {
  const today = taipeiToday();
  const month = today.slice(0, 7);

  try {
    // 循序查詢：postgres.js 會把並行查詢 pipeline 到同一條連線，
    // Supabase 交易模式 pooler 不支援 pipeline，會讓請求卡住。
    const summary = await getLedgerSummary();
    const accounts = await listLedgerAccounts({ ledgerOnly: true });
    const templates = await listTemplates();
    const defaultAccountId = await getDefaultPaymentAccountId();
    const transactions = await listLedgerTransactions({ month, limit: 20 });
    const showAlerts = summary.pending_recurring.length > 0 || summary.anomalies.length > 0;
    const showCats = summary.categories.some((row) => row.amount > 0);
    // 沒有提醒時，分類往上補，避免空列還留下 gap
    const catsRow = showAlerts ? "lg:row-start-4" : "lg:row-start-3";

    return (
      <div className="min-w-0 space-y-2 lg:space-y-5">
        <div>
          <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">記帳</h1>
          <div className="mt-1 text-sm text-slate-500">本月花費分成現金與刷卡。記一筆只要項目加金額，例如「午餐 120」</div>
        </div>
        {/* 只渲染一次。DOM 順序等於手機由上到下；桌面用欄列定位，預算卡跨列，避免把左欄撐開。 */}
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-2 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:grid-rows-[auto_auto_auto_1fr] lg:gap-5">
          <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
            <BudgetGauge summary={summary} />
          </div>
          <div className="min-w-0 lg:col-start-1 lg:row-start-1 lg:self-start">
            <QuickEntry accounts={accounts} templates={templates} defaultAccountId={defaultAccountId} today={today} />
          </div>
          {showAlerts ? (
            <div className="min-w-0 lg:col-start-2 lg:row-start-3 lg:self-start">
              <LedgerAlerts pending={summary.pending_recurring} anomalies={summary.anomalies} />
            </div>
          ) : null}
          <div className="min-w-0 lg:col-start-1 lg:row-span-4 lg:row-start-2 lg:self-start">
            <RecentList
              transactions={transactions}
              accounts={accounts}
              heading="最近紀錄"
              actionHref="/ledger/history"
              actionLabel="全部明細"
            />
          </div>
          {showCats ? (
            <div className={`min-w-0 lg:col-start-2 lg:self-start ${catsRow}`}>
              <CategoryBreakdown categories={summary.categories} />
            </div>
          ) : null}
        </div>
      </div>
    );
  } catch (e) {
    const error = e instanceof Error ? e.message : "讀取失敗";
    return (
      <div className="space-y-4">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">記帳</h1>
        <div className="text-amber-700">{error}</div>
      </div>
    );
  }
}

import { listLedgerAccounts, listRecurringRules } from "@/services/ledger";
import { RecurringManager } from "@/components/ledger/RecurringManager";

export const dynamic = "force-dynamic";

export const metadata = { title: "固定扣款" };

export default async function RecurringPage() {
  try {
    // 循序查詢：交易模式 pooler 不支援 postgres.js pipeline
    const rules = await listRecurringRules();
    const accounts = await listLedgerAccounts({ ledgerOnly: false });
    return (
      <div className="min-w-0 space-y-5">
        <div>
          <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">固定扣款</h1>
          <div className="mt-1 text-sm text-slate-500">每月到期會出現在記帳頁，按入帳才會記錄</div>
        </div>
        <RecurringManager rules={rules} accounts={accounts} />
      </div>
    );
  } catch (e) {
    const error = e instanceof Error ? e.message : "讀取失敗";
    return (
      <div className="space-y-4">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">固定扣款</h1>
        <div className="text-amber-700">{error}</div>
      </div>
    );
  }
}

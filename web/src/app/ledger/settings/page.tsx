import { getMonthlyBudget, listLedgerAccounts, listTemplates } from "@/services/ledger";
import { LedgerSettings } from "@/components/ledger/LedgerSettings";

export const dynamic = "force-dynamic";

export const metadata = { title: "預算與模板" };

export default async function LedgerSettingsPage() {
  try {
    // 循序查詢：交易模式 pooler 不支援 postgres.js pipeline
    const budget = await getMonthlyBudget();
    const accounts = await listLedgerAccounts({ ledgerOnly: false });
    const templates = await listTemplates();
    return (
      <div className="min-w-0 space-y-5">
        <div>
          <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">預算與模板</h1>
          <div className="mt-1 text-sm text-slate-500">設定每月預算與常用記帳模板</div>
        </div>
        <LedgerSettings budget={budget} accounts={accounts} templates={templates} />
      </div>
    );
  } catch (e) {
    const error = e instanceof Error ? e.message : "讀取失敗";
    return (
      <div className="space-y-4">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">預算與模板</h1>
        <div className="text-amber-700">{error}</div>
      </div>
    );
  }
}

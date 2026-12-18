import { getMonthlyBudget, listLedgerAccounts, listTemplates } from "@/services/ledger";
import { LedgerSettings } from "@/components/ledger/LedgerSettings";

export const dynamic = "force-dynamic";

export const metadata = { title: "記帳設定" };

export default async function LedgerSettingsPage() {
  try {
    // 循序查詢：交易模式 pooler 不支援 postgres.js pipeline
    const budget = await getMonthlyBudget();
    const accounts = await listLedgerAccounts({ ledgerOnly: false });
    const templates = await listTemplates();
    return <LedgerSettings budget={budget} accounts={accounts} templates={templates} />;
  } catch (e) {
    const error = e instanceof Error ? e.message : "讀取失敗";
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-extrabold">記帳設定</h1>
        <p className="text-amber-700">{error}</p>
      </div>
    );
  }
}

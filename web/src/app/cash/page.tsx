import { listAccountsWithCash } from "@/services/accounts";
import { CashAccountCards } from "@/components/dashboard/CashAccountCards";
import { formatTwd } from "@/lib/money";


export const dynamic = "force-dynamic";

export default async function CashPage() {
  let accounts;
  let error: string | null = null;
  try {
    accounts = await listAccountsWithCash();
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  if (error) {
    return (
      <div className="space-y-4">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">現金帳戶</h1>
        <p className="text-amber-700">{error}</p>
      </div>
    );
  }

  const sorted = [...accounts!].sort((a, b) => b.cash_balance - a.cash_balance);
  const totalCash = sorted.reduce((s, a) => s + a.cash_balance, 0);
  // 共用帳戶裡別人的錢：不算我的總現金，另外標出來
  const sharedTotal = sorted.reduce((s, a) => s + (a.shared_with ? a.shared_balance : 0), 0);
  const sharedOwners = [...new Set(sorted.map((a) => a.shared_with).filter((v): v is string => !!v))];
  // 現金錢包不拿來買股票，可投資現金只算股票帳戶
  const investableCash = sorted
    .filter((a) => a.use_for_stock !== false)
    .reduce((s, a) => s + a.cash_balance, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">現金帳戶</h1>
          <p className="mt-1 text-sm text-slate-500">
            點擊帳戶卡片可設定用途與付款方式
          </p>
        </div>
{/* 管理帳戶已整合在下方帳戶卡片區的「新增帳戶」modal */}
      </div>

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="metric">
          <div className="metric-label">總現金</div>
          <div className={`metric-value ${totalCash < 0 ? "negative" : ""}`}>{formatTwd(totalCash)}</div>
          <div className="metric-sub">
            {sorted.length} 個帳戶
            {sharedOwners.length > 0 ? ` · 不含${sharedOwners.join("／")} ${formatTwd(sharedTotal)}` : ""}
          </div>
        </div>
        <div className="metric">
          <div className="metric-label">最大現金帳戶</div>
          <div className="metric-value text-xl">{sorted[0]?.name ?? "—"}</div>
          <div className="metric-sub">{sorted[0] ? formatTwd(sorted[0].cash_balance) : "—"}</div>
        </div>
        <div className="metric">
          <div className="metric-label">可投資現金</div>
          <div className="metric-value">{formatTwd(Math.max(investableCash, 0))}</div>
          <div className="metric-sub">負餘額不計入</div>
        </div>
      </section>

      <CashAccountCards accounts={sorted} totalCash={totalCash} />
    </div>
  );
}

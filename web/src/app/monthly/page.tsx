import { getDb } from "@/lib/db";
import { formatTwd, toNumber } from "@/lib/money";
import { formatMonthLabel } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function MonthlyPage() {
  let rows: {
    month: Date;
    total_cash: string;
    total_equity_value: string;
    previous_total_assets: string | null;
    net_deposit: string;
  }[] = [];
  let error: string | null = null;

  try {
    const sql = getDb();
    rows = await sql`
      select month, total_cash, total_equity_value, previous_total_assets, net_deposit
      from monthly_snapshots
      order by month desc
    `;
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  const parsed = rows.map((r) => {
    const cash = toNumber(r.total_cash);
    const equity = toNumber(r.total_equity_value);
    const total = cash + equity;
    const prev = toNumber(r.previous_total_assets);
    const deposit = toNumber(r.net_deposit);
    const contribution = prev > 0 ? total - prev - deposit : null;
    return { label: formatMonthLabel(r.month), cash, equity, total, deposit, contribution };
  });

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold">月度資產</h1>
      {error ? (
        <p className="text-amber-700">{error}</p>
      ) : parsed.length === 0 ? (
        <p className="text-slate-500">尚無月度快照</p>
      ) : (
        <>
          {/* 桌面表格 */}
          <div className="hidden overflow-x-auto rounded-lg border bg-white md:block">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left">
                <tr>
                  <th className="px-4 py-2">月份</th>
                  <th className="px-4 py-2">總現金</th>
                  <th className="px-4 py-2">股票市值</th>
                  <th className="px-4 py-2">總資產</th>
                  <th className="px-4 py-2">本月入金</th>
                  <th className="px-4 py-2">投資貢獻</th>
                </tr>
              </thead>
              <tbody>
                {parsed.map((r) => (
                  <tr key={r.label} className="border-t">
                    <td className="px-4 py-2">{r.label}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(r.cash)}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(r.equity)}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(r.total)}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(r.deposit)}</td>
                    <td className="px-4 py-2 tabular-nums">{r.contribution != null ? formatTwd(r.contribution) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 手機卡片 */}
          <div className="grid gap-2.5 md:hidden">
            {parsed.map((r) => (
              <div key={r.label} className="rounded-xl border bg-white p-4" style={{ borderColor: "var(--line)" }}>
                <div className="mb-2 font-extrabold">{r.label}</div>
                <div className="grid grid-cols-2 gap-y-1 text-sm">
                  <span className="text-slate-500">總資產</span>
                  <span className="text-right font-bold tabular-nums">{formatTwd(r.total)}</span>
                  <span className="text-slate-500">現金</span>
                  <span className="text-right tabular-nums">{formatTwd(r.cash)}</span>
                  <span className="text-slate-500">股票</span>
                  <span className="text-right tabular-nums">{formatTwd(r.equity)}</span>
                  <span className="text-slate-500">入金</span>
                  <span className="text-right tabular-nums">{formatTwd(r.deposit)}</span>
                  <span className="text-slate-500">投資貢獻</span>
                  <span className="text-right tabular-nums">{r.contribution != null ? formatTwd(r.contribution) : "—"}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

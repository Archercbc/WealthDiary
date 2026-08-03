import { listHoldings } from "@/services/holdings";
import { formatTwd, formatNumber } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function HoldingsPage() {
  let holdings: Awaited<ReturnType<typeof listHoldings>> = [];
  let error: string | null = null;
  try {
    holdings = await listHoldings();
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold">持股狀況</h1>
      {error ? (
        <p className="text-amber-700">{error}</p>
      ) : holdings.length === 0 ? (
        <p className="text-slate-500">目前無持股</p>
      ) : (
        <>
          {/* 桌面表格 */}
          <div className="hidden overflow-x-auto rounded-lg border bg-white md:block">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left">
                <tr>
                  <th className="px-4 py-2">代號</th>
                  <th className="px-4 py-2">名稱</th>
                  <th className="px-4 py-2">股數</th>
                  <th className="px-4 py-2">平均成本</th>
                  <th className="px-4 py-2">現價</th>
                  <th className="px-4 py-2">市值</th>
                  <th className="px-4 py-2">未實現損益</th>
                  <th className="px-4 py-2">報酬率</th>
                </tr>
              </thead>
              <tbody>
                {holdings.map((h) => (
                  <tr key={h.security_id} className="border-t">
                    <td className="px-4 py-2 font-medium">{h.symbol}</td>
                    <td className="px-4 py-2">{h.name ?? "—"}</td>
                    <td className="px-4 py-2 tabular-nums">{formatNumber(h.quantity, 0)}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(h.average_cost)}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(h.latest_price)}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(h.market_value)}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(h.unrealized_pnl)}</td>
                    <td className="px-4 py-2 tabular-nums">{(h.return_rate * 100).toFixed(2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 手機卡片 */}
          <div className="grid gap-2.5 md:hidden">
            {holdings.map((h) => (
              <div key={h.security_id} className="rounded-xl border bg-white p-4" style={{ borderColor: "var(--line)" }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="font-extrabold">{h.symbol} <span className="font-normal text-slate-500">{h.name ?? ""}</span></div>
                  <div className={`text-sm font-bold tabular-nums ${h.unrealized_pnl >= 0 ? "positive" : "negative"}`}>
                    {(h.return_rate * 100).toFixed(2)}%
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-y-1 text-sm">
                  <span className="text-slate-500">市值</span>
                  <span className="text-right font-bold tabular-nums">{formatTwd(h.market_value)}</span>
                  <span className="text-slate-500">損益</span>
                  <span className={`text-right tabular-nums ${h.unrealized_pnl >= 0 ? "positive" : "negative"}`}>{formatTwd(h.unrealized_pnl)}</span>
                  <span className="text-slate-500">股數</span>
                  <span className="text-right tabular-nums">{formatNumber(h.quantity, 0)}</span>
                  <span className="text-slate-500">均價 / 現價</span>
                  <span className="text-right tabular-nums">{formatTwd(h.average_cost)} / {formatTwd(h.latest_price)}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

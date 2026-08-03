import { listTrades } from "@/services/trades";
import { formatTwd, formatNumber } from "@/lib/money";
import { formatDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function TradesPage() {
  let trades: Awaited<ReturnType<typeof listTrades>> = [];
  let error: string | null = null;
  try {
    trades = await listTrades();
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold">交易紀錄</h1>
      {error ? (
        <p className="text-amber-700">{error}</p>
      ) : trades.length === 0 ? (
        <p className="text-slate-500">尚無交易紀錄</p>
      ) : (
        <>
          {/* 桌面表格 */}
          <div className="hidden overflow-x-auto rounded-lg border bg-white md:block">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left">
                <tr>
                  <th className="px-4 py-2">日期</th>
                  <th className="px-4 py-2">方向</th>
                  <th className="px-4 py-2">代號</th>
                  <th className="px-4 py-2">股數</th>
                  <th className="px-4 py-2">單價</th>
                  <th className="px-4 py-2">現金影響</th>
                </tr>
              </thead>
              <tbody>
                {trades.map((t) => (
                  <tr key={t.id} className="border-t">
                    <td className="px-4 py-2">{formatDate(t.trade_date)}</td>
                    <td className="px-4 py-2">{t.side === "buy" ? "買入" : "賣出"}</td>
                    <td className="px-4 py-2">{t.symbol}</td>
                    <td className="px-4 py-2 tabular-nums">{formatNumber(t.quantity, 0)}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(t.price)}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(t.cash_impact)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 手機卡片 */}
          <div className="grid gap-2.5 md:hidden">
            {trades.map((t) => (
              <div key={t.id} className="rounded-xl border bg-white p-4" style={{ borderColor: "var(--line)" }}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-extrabold">{t.symbol} · {t.side === "buy" ? "買入" : "賣出"}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {formatDate(t.trade_date)} · {formatNumber(t.quantity, 0)} 股 @ {formatTwd(t.price)}
                    </div>
                  </div>
                  <div className={`text-sm font-bold tabular-nums ${Number(t.cash_impact) >= 0 ? "positive" : "negative"}`}>
                    {formatTwd(t.cash_impact)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

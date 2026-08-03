import { formatTwd, formatNumber } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import type { Holding } from "@/services/holdings";
import Link from "next/link";

type Props = {
  holdings: Holding[];
};

function sourceLabel(source: string | null): string {
  if (source === "twse") return "TWSE";
  if (source === "tpex") return "TPEx";
  if (source === "notion") return "初始匯入";
  if (source === "manual") return "手動";
  return "—";
}

export function HoldingsPanel({ holdings }: Props) {
  if (holdings.length === 0) {
    return <p className="p-4 text-sm text-slate-500">尚無持股，請至「交易」新增買入紀錄。</p>;
  }

  const top = holdings.slice(0, 8);

  return (
    <>
      {/* 桌面表格 */}
      <div className="hidden overflow-x-auto md:block">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-extrabold text-slate-600">
            <tr>
              <th className="px-3.5 py-3">標的</th>
              <th className="px-3.5 py-3">股數</th>
              <th className="px-3.5 py-3">平均成本</th>
              <th className="px-3.5 py-3">現價</th>
              <th className="px-3.5 py-3">市值</th>
              <th className="px-3.5 py-3">損益</th>
              <th className="px-3.5 py-3">報酬率</th>
              <th className="px-3.5 py-3">價格狀態</th>
            </tr>
          </thead>
          <tbody>
            {top.map((h) => (
              <tr key={h.security_id} className="border-t border-slate-100">
                <td className="px-3.5 py-3">
                  <div className="font-extrabold">{h.symbol}</div>
                  <div className="text-xs text-slate-500">{h.name ?? "—"}</div>
                </td>
                <td className="px-3.5 py-3 tabular-nums">{formatNumber(h.quantity, 0)}</td>
                <td className="px-3.5 py-3 tabular-nums">{formatTwd(h.average_cost)}</td>
                <td className="px-3.5 py-3 tabular-nums">{formatTwd(h.latest_price)}</td>
                <td className="px-3.5 py-3 tabular-nums">{formatTwd(h.market_value)}</td>
                <td className={`px-3.5 py-3 tabular-nums ${h.unrealized_pnl >= 0 ? "positive" : "negative"}`}>
                  {formatTwd(h.unrealized_pnl)}
                </td>
                <td className={`px-3.5 py-3 tabular-nums ${h.return_rate >= 0 ? "positive" : "negative"}`}>
                  {(h.return_rate * 100).toFixed(2)}%
                </td>
                <td className="px-3.5 py-3">
                  <span className="badge badge-good">{sourceLabel(h.price_source)}</span>
                  <div className="mt-1 text-xs text-slate-400">
                    {h.price_updated_at ? formatDateTime(h.price_updated_at) : "—"}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 手機卡片 */}
      <div className="grid gap-2.5 p-3 md:hidden">
        {top.map((h) => (
          <div key={h.security_id} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="mb-2.5 flex items-start justify-between gap-3">
              <div>
                <div className="font-extrabold">{h.symbol}</div>
                <div className="text-xs text-slate-500">{h.name ?? "—"}</div>
              </div>
              <span className={`badge ${h.return_rate >= 0 ? "badge-up" : "badge-down"}`}>
                {(h.return_rate * 100).toFixed(2)}%
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs text-slate-500">
              <span>
                市值
                <strong className="mt-1 block text-sm text-slate-900">{formatTwd(h.market_value)}</strong>
              </span>
              <span>
                現價
                <strong className="mt-1 block text-sm text-slate-900">{formatTwd(h.latest_price)}</strong>
              </span>
              <span>
                損益
                <strong className={`mt-1 block text-sm ${h.unrealized_pnl >= 0 ? "positive" : "negative"}`}>
                  {formatTwd(h.unrealized_pnl)}
                </strong>
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-400">
              股數 {formatNumber(h.quantity, 0)} · {sourceLabel(h.price_source)}{" "}
              {h.price_updated_at ? formatDateTime(h.price_updated_at) : ""}
            </div>
          </div>
        ))}
      </div>

      <div className="border-t px-4 py-3 text-right">
        <Link href="/holdings" className="text-sm font-bold text-teal-700 hover:underline">
          查看全部持股
        </Link>
      </div>
    </>
  );
}

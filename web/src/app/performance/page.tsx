import { getPerformanceReport, DEFAULT_MAX_SINGLE_WEIGHT } from "@/services/performance";
import { PerformanceCharts } from "@/components/performance/PerformanceCharts";
import { formatTwd } from "@/lib/money";
import Link from "next/link";

export const dynamic = "force-dynamic";

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function yearStartIso() {
  return `${new Date().getUTCFullYear()}-01-01`;
}

function parseMaxWeight(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX_SINGLE_WEIGHT;
  return Math.min(Math.max(n / 100, 0.05), 1);
}

export default async function PerformancePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; max?: string }>;
}) {
  const sp = await searchParams;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? "") ? sp.from! : yearStartIso();
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to ?? "") ? sp.to! : todayIso();
  const maxWeight = parseMaxWeight(sp.max);
  const maxPct = Math.round(maxWeight * 100);

  let error: string | null = null;
  let report: Awaited<ReturnType<typeof getPerformanceReport>> | null = null;
  try {
    report = await getPerformanceReport({ from, to, maxWeight });
  } catch (e) {
    error = e instanceof Error ? e.message : "無法計算績效";
  }

  if (error || !report) {
    return (
      <div className="space-y-4">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">績效</h1>
        <p className="text-amber-700">{error ?? "無法計算績效"}</p>
      </div>
    );
  }

  const r = report;
  const pnlClass = (n: number) => (n >= 0 ? "positive" : "negative");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">績效</h1>
          <p className="mt-1 text-sm text-slate-500">
            移動平均成本 · 賣出含 0.3% 證交稅 · {from} ～ {to}
          </p>
        </div>
        <Link href="/portfolio" className="btn min-h-9 px-3 text-sm">
          投資組合
        </Link>
      </div>

      <form method="get" className="panel">
        <div className="flex flex-wrap items-end gap-3 p-4">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-bold text-slate-500">起日</span>
            <input type="date" name="from" defaultValue={from} className="rounded-lg border border-slate-200 px-2 py-1.5" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-bold text-slate-500">迄日</span>
            <input type="date" name="to" defaultValue={to} className="rounded-lg border border-slate-200 px-2 py-1.5" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-bold text-slate-500">單一標的上限 %</span>
            <input
              type="number"
              name="max"
              min={5}
              max={100}
              defaultValue={maxPct}
              className="w-24 rounded-lg border border-slate-200 px-2 py-1.5"
            />
          </label>
          <button type="submit" className="btn btn-primary min-h-9 px-4 text-sm">
            套用
          </button>
        </div>
      </form>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="metric">
          <div className="metric-label">期間損益</div>
          <div className={`metric-value ${pnlClass(r.profit)}`}>{formatTwd(r.profit)}</div>
          <div className="metric-sub">期末 − 期初 − 淨入金</div>
        </div>
        <div className="metric">
          <div className="metric-label">報酬率</div>
          <div className={`metric-value ${r.return_rate == null ? "" : pnlClass(r.return_rate)}`}>
            {r.return_rate == null ? "—" : `${(r.return_rate * 100).toFixed(2)}%`}
          </div>
          <div className="metric-sub">相對期初總資產</div>
        </div>
        <div className="metric">
          <div className="metric-label">已實現</div>
          <div className={`metric-value ${pnlClass(r.realized)}`}>{formatTwd(r.realized)}</div>
          <div className="metric-sub">區間內賣出（含稅費）</div>
        </div>
        <div className="metric">
          <div className="metric-label">未實現</div>
          <div className={`metric-value ${pnlClass(r.unrealized)}`}>{formatTwd(r.unrealized)}</div>
          <div className="metric-sub">迄日持股市值 − 成本</div>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">期初資產</div>
          <div className="mt-1 font-extrabold tabular-nums">{formatTwd(r.start_assets)}</div>
          <div className="text-xs text-slate-500">現金 {formatTwd(r.start_cash)} · 股票 {formatTwd(r.start_equity)}</div>
        </div>
        <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">期末資產</div>
          <div className="mt-1 font-extrabold tabular-nums">{formatTwd(r.end_assets)}</div>
          <div className="text-xs text-slate-500">現金 {formatTwd(r.end_cash)} · 股票 {formatTwd(r.end_equity)}</div>
        </div>
        <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">淨入金</div>
          <div className="mt-1 font-extrabold tabular-nums">{formatTwd(r.net_deposit)}</div>
          <div className="text-xs text-slate-500">入金 − 提領（轉帳不計）</div>
        </div>
      </section>

      {r.deviations.length > 0 ? (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">配置偏離</h2>
              <div className="panel-note">單一標的超過 {maxPct}%</div>
            </div>
          </div>
          <div className="divide-y divide-slate-100">
            {r.deviations.map((d) => (
              <div key={d.symbol} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="font-extrabold">
                  {d.symbol} {d.name ?? ""}
                </span>
                <span className="badge badge-warn">{(d.weight * 100).toFixed(1)}%</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-sm text-slate-500">目前沒有單一標的超過 {maxPct}%。</p>
      )}

      <PerformanceCharts
        allocation={r.allocation}
        industryAllocation={r.industry_allocation}
        etfValue={r.etf_value}
        stockValue={r.stock_value}
        contributions={r.contributions}
      />

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">各股明細</h2>
            <div className="panel-note">期間損益 = 已實現 +（期末未實現 − 期初未實現）</div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-bold">標的</th>
                <th className="px-4 py-2 font-bold">類型</th>
                <th className="px-4 py-2 font-bold">產業</th>
                <th className="px-4 py-2 text-right font-bold">市值</th>
                <th className="px-4 py-2 text-right font-bold">占比</th>
                <th className="px-4 py-2 text-right font-bold">已實現</th>
                <th className="px-4 py-2 text-right font-bold">未實現</th>
                <th className="px-4 py-2 text-right font-bold">期間損益</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {r.contributions.map((c) => (
                <tr key={c.security_id}>
                  <td className="px-4 py-2 font-semibold">
                    {c.symbol} <span className="font-normal text-slate-500">{c.name ?? ""}</span>
                  </td>
                  <td className="px-4 py-2 text-slate-500">{c.security_type}</td>
                  <td className="px-4 py-2 text-slate-500">{c.industry ?? "未分類"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatTwd(c.market_value)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{(c.weight * 100).toFixed(1)}%</td>
                  <td className={`px-4 py-2 text-right tabular-nums ${pnlClass(c.realized_period)}`}>
                    {formatTwd(c.realized_period)}
                  </td>
                  <td className={`px-4 py-2 text-right tabular-nums ${pnlClass(c.unrealized)}`}>
                    {formatTwd(c.unrealized)}
                  </td>
                  <td className={`px-4 py-2 text-right tabular-nums font-bold ${pnlClass(c.period_pnl)}`}>
                    {formatTwd(c.period_pnl)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

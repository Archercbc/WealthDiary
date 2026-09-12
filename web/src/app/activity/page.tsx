import Link from "next/link";
import { listTrades } from "@/services/trades";
import { listCashFlows } from "@/services/cashFlows";
import { listClosedPositions } from "@/services/holdings";
import { ClosedPositionsPanel } from "@/components/dashboard/ClosedPositionsPanel";
import { CashFlowBoard } from "@/components/dashboard/CashFlowBoard";
import { getDb } from "@/lib/db";
import { formatTwd, formatNumber, toNumber } from "@/lib/money";
import { formatDate, formatMonthLabel, formatIsoDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab = "trades" } = await searchParams;
  let error: string | null = null;
  let trades: Awaited<ReturnType<typeof listTrades>> = [];
  let flows: Awaited<ReturnType<typeof listCashFlows>> = [];
  let closed: Awaited<ReturnType<typeof listClosedPositions>> = [];
  let monthly: { month: string; total_assets: number; incomplete: boolean }[] = [];

  try {
    trades = await listTrades();
    flows = await listCashFlows();
    closed = await listClosedPositions();
    const rows = await getDb()<
      { month: Date; total_cash: string; total_equity_value: string; source: string }[]
    >`select month, total_cash, total_equity_value, source from monthly_snapshots order by month desc`;
    monthly = rows.map((r) => {
      const cash = toNumber(r.total_cash);
      const equity = toNumber(r.total_equity_value);
      return {
        month: formatMonthLabel(r.month),
        total_assets: cash + equity,
        incomplete: r.source === "notion-incomplete" || (cash === 0 && equity === 0),
      };
    });
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  const tabs = [
    { id: "trades", label: "交易紀錄" },
    { id: "closed", label: "已結清持股" },
    { id: "flows", label: "資金流" },
    { id: "monthly", label: "月度快照" },
  ] as const;

  const closedTotal = closed.reduce((s, c) => s + c.realized_pnl, 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold">歷史紀錄</h1>
        <p className="mt-1 text-sm text-slate-500">交易、資金流與月度快照集中查閱</p>
      </div>

      {error ? <p className="text-amber-700">{error}</p> : null}

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={`/activity?tab=${t.id}`}
            className={`btn min-h-9 px-3 text-sm ${tab === t.id ? "btn-primary" : ""}`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === "trades" ? (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">交易紀錄</h2>
              <div className="panel-note">{trades.length} 筆</div>
            </div>
            <Link href="/trades" className="btn min-h-9 px-3 text-sm">
              查看完整紀錄
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {trades.slice(0, 30).map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <div className="font-extrabold">
                    {t.symbol} · {t.side === "buy" ? "買入" : "賣出"}
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDate(t.trade_date)} · {formatNumber(t.quantity, 0)} 股 · {t.account_name}
                  </div>
                </div>
                <div className={`tabular-nums ${Number(t.cash_impact) >= 0 ? "positive" : "negative"}`}>
                  {formatTwd(t.cash_impact)}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === "closed" ? (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">已結清持股</h2>
              <div className="panel-note">曾經持有、目前股數為 0 · {closed.length} 檔</div>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-500">累計已實現損益</div>
              <div className={`text-lg font-extrabold tabular-nums ${closedTotal >= 0 ? "positive" : "negative"}`}>
                {formatTwd(closedTotal)}
              </div>
            </div>
          </div>
          {closed.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-slate-400">還沒有完全賣出的標的</div>
          ) : (
            <ClosedPositionsPanel positions={closed} />
          )}
        </div>
      ) : null}

      {tab === "flows" ? (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">資金流</h2>
              <div className="panel-note">入金 / 提領 / 轉帳 · {flows.length} 筆</div>
            </div>
          </div>
          <CashFlowBoard
            flows={flows.map((f) => ({
              id: f.id,
              flow_date: formatIsoDate(f.flow_date),
              flow_type: f.flow_type,
              amount: f.amount,
              note: f.note,
              title: f.title,
              from_account_name: f.from_account_name ?? null,
              to_account_name: f.to_account_name ?? null,
            }))}
          />
        </div>
      ) : null}

      {tab === "monthly" ? (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">月度快照</h2>
              <div className="panel-note">{monthly.length} 個月</div>
            </div>
            <Link href="/monthly" className="btn min-h-9 px-3 text-sm">
              查看完整紀錄
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {monthly.map((m) => (
              <div key={m.month} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="font-extrabold">{m.month}</span>
                {m.incomplete ? (
                  <span className="badge badge-warn">待補</span>
                ) : (
                  <span className="tabular-nums">{formatTwd(m.total_assets)}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

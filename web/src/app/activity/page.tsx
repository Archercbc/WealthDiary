import Link from "next/link";
import { listTrades, listJournal } from "@/services/trades";
import { listCashFlows } from "@/services/cashFlows";
import { listDividends, summarizeDividends } from "@/services/dividends";
import { listAccounts } from "@/services/accounts";
import { listSecurities } from "@/services/securities";
import { listClosedPositions } from "@/services/holdings";
import { JournalList } from "@/components/activity/JournalList";
import { DividendForm } from "@/components/activity/DividendForm";
import { ClosedPositionsPanel } from "@/components/dashboard/ClosedPositionsPanel";
import { CashFlowBoard } from "@/components/dashboard/CashFlowBoard";
import { getDb } from "@/lib/db";
import { formatTwd, formatNumber, toNumber } from "@/lib/money";
import { formatDate, formatMonthLabel, formatIsoDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; q?: string; security_id?: string; year?: string }>;
}) {
  const sp = await searchParams;
  const tab = sp.tab ?? "trades";
  let error: string | null = null;
  let trades: Awaited<ReturnType<typeof listTrades>> = [];
  let journal: Awaited<ReturnType<typeof listJournal>> = [];
  let flows: Awaited<ReturnType<typeof listCashFlows>> = [];
  let closed: Awaited<ReturnType<typeof listClosedPositions>> = [];
  let monthly: { month: string; total_assets: number; incomplete: boolean }[] = [];
  let dividends: Awaited<ReturnType<typeof listDividends>> = [];
  let divSummary: Awaited<ReturnType<typeof summarizeDividends>> = { total: 0, by_security: [] };
  let accountsOpts: { id: string; label: string }[] = [];
  let securitiesOpts: { id: string; label: string }[] = [];

  try {
    // 只抓目前分頁需要的資料
    if (tab === "trades") trades = await listTrades(50);
    else if (tab === "journal") {
      journal = await listJournal({ securityId: sp.security_id || undefined, q: sp.q });
      securitiesOpts = (await listSecurities()).map((s) => ({
        id: s.id,
        label: `${s.symbol}${s.name ? ` ${s.name}` : ""}`,
      }));
    } else if (tab === "closed") closed = await listClosedPositions();
    else if (tab === "flows") flows = await listCashFlows(50);
    else if (tab === "dividends") {
      const year = sp.year ? Number(sp.year) : undefined;
      dividends = await listDividends({ year: Number.isFinite(year) ? year : undefined });
      divSummary = await summarizeDividends(Number.isFinite(year) ? year : undefined);
      accountsOpts = (await listAccounts()).map((a) => ({ id: a.id, label: a.name }));
      securitiesOpts = (await listSecurities()).map((s) => ({
        id: s.id,
        label: `${s.symbol}${s.name ? ` ${s.name}` : ""}`,
      }));
    } else {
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
    }
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  const tabs = [
    { id: "trades", label: "交易紀錄" },
    { id: "closed", label: "已結清持股" },
    { id: "journal", label: "交易日記" },
    { id: "dividends", label: "股利" },
    { id: "flows", label: "資金流" },
    { id: "monthly", label: "月度快照" },
  ] as const;

  const closedTotal = closed.reduce((s, c) => s + c.realized_pnl, 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">歷史紀錄</h1>
        <p className="mt-1 text-sm text-slate-500">交易、已結清、日記、股利、資金流與月度快照</p>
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
                    {t.reason ? ` · ${t.reason}` : ""}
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

      {tab === "journal" ? (
        <div className="space-y-4">
          <form method="get" className="flex flex-wrap gap-2">
            <input type="hidden" name="tab" value="journal" />
            <select name="security_id" defaultValue={sp.security_id ?? ""} className="rounded-lg border px-3 py-2 text-sm">
              <option value="">全部標的</option>
              {securitiesOpts.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
            <input name="q" defaultValue={sp.q ?? ""} placeholder="搜尋理由／日記" className="rounded-lg border px-3 py-2 text-sm" />
            <button type="submit" className="btn min-h-9 px-3 text-sm">篩選</button>
          </form>
          <div className="panel">
            <div className="panel-head">
              <h2 className="panel-title">交易日記</h2>
            </div>
            <JournalList rows={journal} />
          </div>
        </div>
      ) : null}

      {tab === "dividends" ? (
        <div className="space-y-4">
          <section className="grid gap-3 sm:grid-cols-2">
            <div className="metric">
              <div className="metric-label">配息合計</div>
              <div className="metric-value">{formatTwd(divSummary.total)}</div>
            </div>
            <div className="rounded-xl border bg-white p-4 text-sm" style={{ borderColor: "var(--line)" }}>
              {divSummary.by_security.length === 0 ? (
                <p className="text-slate-500">尚無配息</p>
              ) : (
                divSummary.by_security.slice(0, 6).map((s) => (
                  <div key={s.symbol} className="flex justify-between py-0.5">
                    <span>{s.symbol}</span>
                    <strong className="tabular-nums">{formatTwd(s.amount)}</strong>
                  </div>
                ))
              )}
            </div>
          </section>
          <div className="panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">登錄配息</h2>
                <div className="panel-note">確認後才入帳，會新增一筆入金</div>
              </div>
            </div>
            <DividendForm accounts={accountsOpts} securities={securitiesOpts} />
          </div>
          <div className="panel">
            <div className="panel-head">
              <h2 className="panel-title">配息紀錄</h2>
            </div>
            <div className="divide-y divide-slate-100">
              {dividends.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div>
                    <div className="font-extrabold">{d.symbol} {d.security_name ?? ""}</div>
                    <div className="text-xs text-slate-500">
                      {formatDate(d.pay_date)} · {formatNumber(d.shares, 0)} 股 · {d.account_name}
                    </div>
                  </div>
                  <div className="tabular-nums font-bold">{formatTwd(d.amount)}</div>
                </div>
              ))}
            </div>
          </div>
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
              from_shared_with: f.from_shared_with ?? null,
              to_shared_with: f.to_shared_with ?? null,
              for_shared_owner: f.for_shared_owner === true,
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

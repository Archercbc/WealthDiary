import { getDashboardSummary } from "@/services/dashboard";
import { listAccounts } from "@/services/accounts";
import { listSecurities } from "@/services/securities";
import { DashboardToolbar } from "@/components/dashboard/DashboardToolbar";
import { DashboardCharts } from "@/components/dashboard/DashboardCharts";
import { AlertsPanel } from "@/components/dashboard/AlertsPanel";
import { StockCardsWithDetail } from "@/components/dashboard/StockCardsWithDetail";
import { formatTwd, formatNumber } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import Link from "next/link";

export const dynamic = "force-dynamic";

type DashSummary = Awaited<ReturnType<typeof getDashboardSummary>>;

function buildInsight(s: DashSummary) {
  const complete = s.monthly_trend.filter((m) => !m.incomplete && m.total_assets > 0);
  const prev = complete[complete.length - 1];
  let trendLabel = "尚無足夠月度資料判斷走勢";
  let trendUp: boolean | null = null;
  if (prev) {
    const delta = s.total_assets - prev.total_assets;
    trendUp = delta >= 0;
    trendLabel =
      delta >= 0
        ? `較 ${prev.month} 上升 ${formatTwd(delta)}`
        : `較 ${prev.month} 下降 ${formatTwd(Math.abs(delta))}`;
  }

  const winner = [...s.holdings].sort((a, b) => b.unrealized_pnl - a.unrealized_pnl)[0];
  const loser = [...s.holdings].sort((a, b) => a.unrealized_pnl - b.unrealized_pnl)[0];

  return {
    trendLabel,
    trendUp,
    topCash: s.top_cash_account,
    winner,
    loser,
    alertCount: s.alerts.length,
    priceOk: s.price_status.priced_count === s.price_status.total_count && s.price_status.total_count > 0,
  };
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      {message}
    </div>
  );
}

export default async function DashboardPage() {
  // 各區塊獨立 fetch，任一失敗不影響整頁
  let summary: DashSummary | null = null;
  let summaryError: string | null = null;
  let accountsOpts: { id: string; label: string }[] = [];
  let securitiesOpts: { id: string; label: string }[] = [];

  try {
    summary = await getDashboardSummary();
  } catch (e) {
    summaryError = e instanceof Error ? e.message : "無法載入總覽資料";
  }

  try {
    const accounts = await listAccounts();
    accountsOpts = accounts.map((a) => ({ id: a.id, label: a.name }));
  } catch {
    /* 帳戶載入失敗不阻斷頁面 */
  }

  try {
    const securities = await listSecurities();
    securitiesOpts = securities.map((s) => ({
      id: s.id,
      label: `${s.symbol}${s.name ? ` ${s.name}` : ""}`,
    }));
  } catch {
    /* 同上 */
  }

  // 全部失敗時仍顯示有用資訊
  if (!summary) {
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-extrabold">總覽</h1>
        <ErrorBanner message={summaryError ?? "無法連線資料庫，請稍後重新整理頁面。"} />
      </div>
    );
  }

  const s = summary;
  const insight = buildInsight(s);

  return (
    <div className="space-y-5">
      <DashboardToolbar
        totalAssets={s.total_assets}
        cashRatio={s.cash_ratio}
        equityRatio={s.equity_ratio}
        unrealizedPnl={s.unrealized_pnl}
        trendLabel={insight.trendLabel}
        trendUp={insight.trendUp}
        priceStatus={s.price_status}
        accounts={accountsOpts}
        securities={securitiesOpts}
      />

      {/* 決策摘要卡片 */}
      <section className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">最大現金帳戶</div>
          <div className="mt-1 truncate font-extrabold">{insight.topCash?.name ?? "—"}</div>
          <div className="mt-0.5 text-sm tabular-nums text-slate-500">
            {insight.topCash ? formatTwd(insight.topCash.cash_balance) : "—"}
          </div>
        </div>
        <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">賺最多</div>
          <div className="mt-1 font-extrabold">
            {insight.winner ? `${insight.winner.symbol} ${insight.winner.name ?? ""}` : "—"}
          </div>
          <div className={`mt-0.5 text-sm tabular-nums ${(insight.winner?.unrealized_pnl ?? 0) >= 0 ? "positive" : "negative"}`}>
            {insight.winner ? formatTwd(insight.winner.unrealized_pnl) : "—"}
          </div>
        </div>
        <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">虧最多</div>
          <div className="mt-1 font-extrabold">
            {insight.loser ? `${insight.loser.symbol} ${insight.loser.name ?? ""}` : "—"}
          </div>
          <div className={`mt-0.5 text-sm tabular-nums ${(insight.loser?.unrealized_pnl ?? 0) >= 0 ? "positive" : "negative"}`}>
            {insight.loser ? formatTwd(insight.loser.unrealized_pnl) : "—"}
          </div>
        </div>
        <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">狀態</div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {insight.alertCount > 0 ? (
              <span className="badge badge-danger">待處理 {insight.alertCount}</span>
            ) : (
              <span className="badge badge-good">無異常</span>
            )}
            {insight.priceOk ? (
              <span className="badge badge-good">股價齊全</span>
            ) : (
              <span className="badge badge-warn">股價待補</span>
            )}
          </div>
          <div className="mt-1 text-sm text-slate-500">
            現金 {(s.cash_ratio * 100).toFixed(1)}% · 股票 {(s.equity_ratio * 100).toFixed(1)}%
          </div>
        </div>
      </section>

      {/* 圖表區 */}
      <DashboardCharts
        monthlyTrend={s.monthly_trend}
        holdings={s.holdings}
        accounts={s.accounts}
        totalCash={s.total_cash}
        totalEquity={s.total_equity_value}
      />

      {/* 持股卡片 */}
      {s.holdings.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">持股概覽</h2>
              <div className="panel-note">點擊看詳情</div>
            </div>
            <Link href="/portfolio" className="btn min-h-9 px-3 text-sm">
              投資組合
            </Link>
          </div>
          <StockCardsWithDetail holdings={s.holdings} priceHistory={s.price_history} />
        </section>
      )}

      {/* 底部：近期動態 + 待處理 */}
      <section className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.8fr)]">
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">近期交易</h2>
              <div className="panel-note">快速回顧紀律</div>
            </div>
            <Link href="/activity" className="btn min-h-9 px-3 text-sm">
              查看完整紀錄
            </Link>
          </div>
          {s.recent_trades.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-slate-400">尚無交易紀錄</div>
          ) : (
            <div className="grid gap-2.5 p-3 sm:grid-cols-2">
              {s.recent_trades.slice(0, 6).map((t, i) => (
                <div key={i} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-extrabold">
                        {t.symbol} · {t.side === "buy" ? "買入" : "賣出"}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {formatDate(t.trade_date)} · {formatNumber(t.quantity, 0)} 股
                      </div>
                    </div>
                    <div className={`tabular-nums font-bold ${Number(t.cash_impact) >= 0 ? "positive" : "negative"}`}>
                      {formatTwd(t.cash_impact)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">需要處理</h2>
              <div className="panel-note">異常與資料缺口</div>
            </div>
            {s.alerts.length > 0 ? <span className="badge badge-danger">{s.alerts.length}</span> : null}
          </div>
          <AlertsPanel alerts={s.alerts} />
          <div className="border-t border-slate-100 px-4 py-3">
            <div className="mb-2 text-xs font-bold text-slate-500">月度快照</div>
            <div className="grid gap-1.5 text-sm">
              {s.monthly_trend.map((m) => (
                <div key={m.month} className="flex justify-between gap-2">
                  <span>{m.month}</span>
                  {m.incomplete ? (
                    <span className="badge badge-warn">待補</span>
                  ) : (
                    <span className="tabular-nums text-slate-600">{formatTwd(m.total_assets)}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

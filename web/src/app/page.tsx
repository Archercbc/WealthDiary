import { getDashboardSummary } from "@/services/dashboard";
import { listClosedPositions } from "@/services/holdings";
import { getLedgerSummary, type LedgerSummary } from "@/services/ledger";
import { DashboardToolbar } from "@/components/dashboard/DashboardToolbar";
import { DeferredDashboardCharts } from "@/components/dashboard/DeferredDashboardCharts";
import { AlertsPanel } from "@/components/dashboard/AlertsPanel";
import { StockCardsWithDetail } from "@/components/dashboard/StockCardsWithDetail";
import { LazyMount } from "@/components/ui/LazyMount";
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

  return { trendLabel, trendUp };
}

function LedgerLifeCard({ summary }: { summary: LedgerSummary }) {
  const hasBudget = summary.budget > 0;
  const left = summary.today_budget - summary.today_spent;
  const over = hasBudget && left < 0;
  return (
    <Link
      href="/ledger"
      className="rounded-xl border bg-white px-4 py-3 transition hover:shadow-md"
      style={{ borderColor: "var(--line)" }}
    >
      <div className="text-xs font-bold text-slate-500">
        {hasBudget ? (over ? "生活 · 今日超支" : "生活 · 今日可用") : "生活 · 本月支出"}
      </div>
      {hasBudget ? (
        <div className={`mt-1 text-xl font-extrabold tabular-nums ${over ? "text-[var(--amber)]" : "text-slate-900"}`}>
          {formatTwd(Math.abs(left))}
        </div>
      ) : (
        <div className="mt-1 text-xl font-extrabold tabular-nums text-slate-900">{formatTwd(summary.spent)}</div>
      )}
      <div className="mt-0.5 text-xs text-slate-500">
        {hasBudget
          ? `本月支出 ${formatTwd(summary.spent)} / 預算 ${formatTwd(summary.budget)}`
          : "設定預算"}
      </div>
    </Link>
  );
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

  try {
    summary = await getDashboardSummary();
  } catch (e) {
    summaryError = e instanceof Error ? e.message : "無法載入總覽資料";
  }

  let closedPositions: Awaited<ReturnType<typeof listClosedPositions>> = [];
  try {
    closedPositions = await listClosedPositions();
  } catch {
    /* 已結清持股讀取失敗時視為 0 檔 */
  }

  // 記帳失敗不能拖垮總覽；循序查詢，避免 pooler pipeline
  let ledger: LedgerSummary | null = null;
  try {
    ledger = await getLedgerSummary();
  } catch {
    ledger = null;
  }

  // 全部失敗時仍顯示有用資訊
  if (!summary) {
    return (
      <div className="space-y-5">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">總覽</h1>
        <ErrorBanner message={summaryError ?? "無法連線資料庫，請稍後重新整理頁面。"} />
      </div>
    );
  }

  const s = summary;
  const insight = buildInsight(s);

  const totalCost = s.holdings.reduce((sum, h) => sum + h.total_cost, 0);
  const unrealizedRate = totalCost > 0 ? s.unrealized_pnl / totalCost : 0;
  const realizedPnl = closedPositions.reduce((sum, c) => sum + c.realized_pnl, 0);
  const totalReturn = s.unrealized_pnl + realizedPnl;

  return (
    <div className="space-y-5">
      <DashboardToolbar
        totalAssets={s.total_assets}
        cashRatio={s.cash_ratio}
        equityRatio={s.equity_ratio}
        trendLabel={insight.trendLabel}
        trendUp={insight.trendUp}
      />

      {/* 績效摘要：賺／虧最多與帳戶資訊已有專屬面板，這裡只放不重複的損益數字 */}
      <section className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">未實現損益</div>
          <div className={`mt-1 text-xl font-extrabold tabular-nums ${s.unrealized_pnl >= 0 ? "positive" : "negative"}`}>
            {formatTwd(s.unrealized_pnl)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            持股 {s.holdings_count} 檔 · {unrealizedRate >= 0 ? "+" : ""}
            {(unrealizedRate * 100).toFixed(1)}%
          </div>
        </div>

        <Link
          href="/activity?tab=closed"
          className="rounded-xl border bg-white px-4 py-3 transition hover:shadow-md"
          style={{ borderColor: "var(--line)" }}
        >
          <div className="text-xs font-bold text-slate-500">已實現損益</div>
          <div className={`mt-1 text-xl font-extrabold tabular-nums ${realizedPnl >= 0 ? "positive" : "negative"}`}>
            {formatTwd(realizedPnl)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            已出清 {closedPositions.length} 檔 · 看買賣時間
          </div>
        </Link>

        <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">總報酬</div>
          <div className={`mt-1 text-xl font-extrabold tabular-nums ${totalReturn >= 0 ? "positive" : "negative"}`}>
            {formatTwd(totalReturn)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">未實現 + 已實現</div>
        </div>

        {ledger ? <LedgerLifeCard summary={ledger} /> : null}
      </section>

      {/* 圖表區 */}
      <DeferredDashboardCharts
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
          <LazyMount minHeight={280}>
            <StockCardsWithDetail holdings={s.holdings} priceHistory={s.price_history} />
          </LazyMount>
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

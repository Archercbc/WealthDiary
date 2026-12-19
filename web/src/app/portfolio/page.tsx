import Link from "next/link";
import { listHoldings, getPriceHistoryMap } from "@/services/holdings";
import { StockCardsWithDetail } from "@/components/dashboard/StockCardsWithDetail";
import { formatTwd } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function PortfolioPage() {
  let holdings;
  let priceHistory: Record<string, import("@/services/holdings").PricePoint[]> = {};
  let error: string | null = null;
  try {
    holdings = await listHoldings();
    const map = await getPriceHistoryMap();
    priceHistory = Object.fromEntries(map);
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  if (error) {
    return (
      <div className="space-y-4">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">投資組合</h1>
        <p className="text-amber-700">{error}</p>
      </div>
    );
  }

  const list = holdings!;
  const equity = list.reduce((s, h) => s + h.market_value, 0);
  const etfs = list.filter((h) => h.security_type === "ETF");
  const stocks = list.filter((h) => h.security_type !== "ETF");
  const etfValue = etfs.reduce((s, h) => s + h.market_value, 0);
  const stockValue = equity - etfValue;
  const pnl = list.reduce((s, h) => s + h.unrealized_pnl, 0);
  const winners = list.filter((h) => h.unrealized_pnl > 0).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">投資組合</h1>
          <p className="mt-1 text-sm text-slate-500">點擊任一張股票卡片查看詳情</p>
        </div>
        <div className="flex gap-2">
          <Link href="/performance" className="btn btn-primary min-h-9 px-3 text-sm">
            績效報表
          </Link>
          <Link href="/securities" className="btn min-h-9 px-3 text-sm">
            股票主檔
          </Link>
        </div>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="metric">
          <div className="metric-label">股票市值</div>
          <div className="metric-value">{formatTwd(equity)}</div>
          <div className="metric-sub">{list.length} 檔</div>
        </div>
        <div className="metric">
          <div className="metric-label">未實現損益</div>
          <div className={`metric-value ${pnl >= 0 ? "positive" : "negative"}`}>{formatTwd(pnl)}</div>
          <div className="metric-sub">{winners} / {list.length} 檔為正</div>
        </div>
        <div className="metric">
          <div className="metric-label">ETF</div>
          <div className="metric-value">{formatTwd(etfValue)}</div>
          <div className="metric-sub">{equity > 0 ? `${Math.round((etfValue / equity) * 100)}%` : "—"}</div>
        </div>
        <div className="metric">
          <div className="metric-label">個股</div>
          <div className="metric-value">{formatTwd(stockValue)}</div>
          <div className="metric-sub">{equity > 0 ? `${Math.round((stockValue / equity) * 100)}%` : "—"}</div>
        </div>
      </section>

      {etfs.length > 0 ? (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">ETF</h2>
              <div className="panel-note">{etfs.length} 檔 · {formatTwd(etfValue)}</div>
            </div>
          </div>
          <StockCardsWithDetail holdings={etfs} priceHistory={priceHistory} />
        </div>
      ) : null}

      {stocks.length > 0 ? (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">個股</h2>
              <div className="panel-note">{stocks.length} 檔 · {formatTwd(stockValue)}</div>
            </div>
          </div>
          <StockCardsWithDetail holdings={stocks} priceHistory={priceHistory} />
        </div>
      ) : null}

      {list.length === 0 ? (
        <p className="text-sm text-slate-500">目前沒有持股。新增交易後這裡會出現股票卡片。</p>
      ) : null}
    </div>
  );
}

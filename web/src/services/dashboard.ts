import { listAccountsWithCash } from "@/services/accounts";
import { listHoldings, sumMarketValue, sumUnrealizedPnl, getPriceHistoryMap, type Holding, type PricePoint } from "@/services/holdings";
import { getPriceStatus, type PriceStatus } from "@/services/prices";
import { getDb } from "@/lib/db";
import { toNumber } from "@/lib/money";
import { formatMonthLabel } from "@/lib/dates";

export type ReconciliationAlert = {
  level: "danger" | "warn" | "info";
  title: string;
  text: string;
};

export type AccountCashShare = {
  id: string;
  name: string;
  institution: string | null;
  cash_balance: number;
  share_of_cash: number; // 0–1；總現金為 0 時為 0
};

export type DashboardSummary = {
  total_cash: number;
  total_equity_value: number;
  total_assets: number;
  unrealized_pnl: number;
  cash_ratio: number;
  equity_ratio: number;
  holdings_count: number;
  securities_count: number;
  accounts_count: number;
  top_cash_account: AccountCashShare | null;
  accounts: AccountCashShare[];
  needs_reconciliation: boolean;
  alerts: ReconciliationAlert[];
  price_status: PriceStatus;
  holdings: Holding[];
  price_history: Record<string, PricePoint[]>;
  recent_trades: Awaited<ReturnType<typeof getRecentTrades>>;
  monthly_trend: Awaited<ReturnType<typeof getMonthlyTrend>>;
};

async function getRecentTrades() {
  const sql = getDb();
  return sql<
    {
      trade_date: Date;
      side: string;
      symbol: string;
      quantity: string;
      price: string;
      cash_impact: string;
    }[]
  >`
    select t.trade_date, t.side, s.symbol, t.quantity, t.price, ta.cash_impact
    from trades t
    join securities s on s.id = t.security_id
    join trade_amounts ta on ta.id = t.id
    order by t.trade_date desc
    limit 10
  `;
}

async function getMonthlyTrend() {
  const sql = getDb();
  const rows = await sql<
    {
      month: Date;
      total_cash: string;
      total_equity_value: string;
      net_deposit: string;
      source: string;
    }[]
  >`
    select month, total_cash, total_equity_value, net_deposit, source
    from monthly_snapshots
    order by month asc
  `;

  return rows.map((r) => {
    const totalCash = toNumber(r.total_cash);
    const equity = toNumber(r.total_equity_value);
    const totalAssets = totalCash + equity;
    const incomplete = r.source === "notion-incomplete" || (totalCash === 0 && equity === 0);
    return {
      month: formatMonthLabel(r.month),
      total_assets: totalAssets,
      total_cash: totalCash,
      total_equity_value: equity,
      net_deposit: toNumber(r.net_deposit),
      incomplete,
    };
  });
}

function buildAlerts(
  totalCash: number,
  monthlyTrend: Awaited<ReturnType<typeof getMonthlyTrend>>
): ReconciliationAlert[] {
  const alerts: ReconciliationAlert[] = [];

  if (totalCash < 0) {
    alerts.push({
      level: "danger",
      title: "總現金為負",
      text: `目前總現金 ${Math.round(totalCash).toLocaleString("zh-TW")} 元。請確認銀行餘額、交割款、入金是否完整匯入。`,
    });
  }

  for (const m of monthlyTrend.filter((x) => x.incomplete)) {
    alerts.push({
      level: "warn",
      title: `${m.month} 月度快照未完成`,
      text: "月份已存在，但現金、股票市值與入金數值尚未寫入。",
    });
  }

  return alerts;
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  const accounts = await listAccountsWithCash();
  const holdings = await listHoldings();
  const recentTrades = await getRecentTrades();
  const monthlyTrend = await getMonthlyTrend();
  const priceStatus = await getPriceStatus();
  const priceHistoryMap = await getPriceHistoryMap();

  const [secCount] = await getDb()<{ count: string }[]>`
    select count(*)::text as count from securities
  `;

  const totalCash = accounts.reduce((s, a) => s + a.cash_balance, 0);
  const totalEquity = sumMarketValue(holdings);
  const totalAssets = totalCash + totalEquity;
  const alerts = buildAlerts(totalCash, monthlyTrend);

  const accountShares: AccountCashShare[] = accounts
    .map((a) => ({
      id: a.id,
      name: a.name,
      institution: a.institution,
      cash_balance: a.cash_balance,
      share_of_cash: totalCash > 0 ? a.cash_balance / totalCash : 0,
    }))
    .sort((a, b) => b.cash_balance - a.cash_balance);

  return {
    total_cash: totalCash,
    total_equity_value: totalEquity,
    total_assets: totalAssets,
    unrealized_pnl: sumUnrealizedPnl(holdings),
    cash_ratio: totalAssets > 0 ? totalCash / totalAssets : 0,
    equity_ratio: totalAssets > 0 ? totalEquity / totalAssets : 0,
    holdings_count: holdings.length,
    securities_count: Number(secCount?.count ?? 0),
    accounts_count: accounts.length,
    top_cash_account: accountShares[0] ?? null,
    accounts: accountShares,
    needs_reconciliation: alerts.length > 0,
    alerts,
    price_status: priceStatus,
    holdings,
    price_history: Object.fromEntries(priceHistoryMap),
    recent_trades: recentTrades,
    monthly_trend: monthlyTrend,
  };
}

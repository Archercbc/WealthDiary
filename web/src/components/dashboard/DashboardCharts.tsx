"use client";

import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  PieChart, Pie, Cell, ResponsiveContainer,
} from "recharts";
import { formatTwd } from "@/lib/money";
import type { AccountCashShare, DashboardSummary } from "@/services/dashboard";
import type { Holding } from "@/services/holdings";

const ACCOUNT_COLORS = ["#0f766e", "#4f46e5", "#b7791f", "#64748b", "#0ea5e9", "#a855f7"];
const ALLOC_COLORS = ["#0f766e", "#94a3b8"];

type Props = {
  monthlyTrend: DashboardSummary["monthly_trend"];
  holdings: Holding[];
  accounts: AccountCashShare[];
  totalCash: number;
  totalEquity: number;
};

function fmtW(v: number) {
  return `${(v / 10000).toFixed(1)}萬`;
}

function TrendTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ name: string; value: number; color: string }>; label?: string }) {
  if (!active || !payload?.length) return null;
  const cash = payload.find((p) => p.name === "現金")?.value ?? 0;
  const eq = payload.find((p) => p.name === "股票")?.value ?? 0;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg">
      <div className="mb-1 font-bold">{label}</div>
      <div className="flex items-center gap-2"><i className="h-2 w-2 rounded bg-teal-700" />股票 {formatTwd(eq)}</div>
      <div className="flex items-center gap-2"><i className="h-2 w-2 rounded bg-slate-400" />現金 {formatTwd(cash)}</div>
      <div className="mt-1 border-t pt-1 font-bold">總計 {formatTwd(cash + eq)}</div>
    </div>
  );
}

function PieTooltipContent({ active, payload }: { active?: boolean; payload?: Array<{ name: string; value: number }> }) {
  if (!active || !payload?.length) return null;
  const item = payload[0];
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg">
      <div className="font-bold">{item.name}</div>
      <div>{formatTwd(item.value)}</div>
    </div>
  );
}

const RADIAN = Math.PI / 180;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function renderPieLabel(props: any) {
  const { cx, cy, midAngle, innerRadius, outerRadius, percent } = props;
  if (!percent || percent < 0.05) return null;
  const radius = innerRadius + (outerRadius - innerRadius) * 0.5;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN);
  return (
    <text x={x} y={y} fill="white" textAnchor="middle" dominantBaseline="central" fontSize={12} fontWeight="bold">
      {`${(percent * 100).toFixed(0)}%`}
    </text>
  );
}

export function DashboardCharts({ monthlyTrend, holdings, accounts, totalCash, totalEquity }: Props) {
  const completeMonths = monthlyTrend.filter((p) => !p.incomplete && p.total_assets > 0);
  const currentPoint = {
    month: "目前",
    total_assets: totalCash + totalEquity,
    total_cash: Math.max(totalCash, 0),
    total_equity_value: totalEquity,
  };
  const chartPoints = [...completeMonths, currentPoint];

  const totalAssets = totalCash + totalEquity;
  const equityPct = totalAssets > 0 ? (totalEquity / totalAssets) * 100 : 0;

  const allocData = [
    { name: "股票", value: Math.max(totalEquity, 0) },
    { name: "現金", value: Math.max(totalCash, 0) },
  ].filter((d) => d.value > 0);

  const winners = [...holdings].filter((h) => h.unrealized_pnl > 0).sort((a, b) => b.unrealized_pnl - a.unrealized_pnl).slice(0, 3);
  const losers = [...holdings].filter((h) => h.unrealized_pnl < 0).sort((a, b) => a.unrealized_pnl - b.unrealized_pnl).slice(0, 3);
  const pnlMax = Math.max(...[...winners, ...losers].map((h) => Math.abs(h.unrealized_pnl)), 1);

  const etfValue = holdings.filter((h) => h.security_type === "ETF").reduce((s, h) => s + h.market_value, 0);
  const stockValue = totalEquity - etfValue;
  const etfPct = totalEquity > 0 ? (etfValue / totalEquity) * 100 : 0;

  const top3Value = holdings.slice(0, 3).reduce((s, h) => s + h.market_value, 0);
  const concentration = totalEquity > 0 ? (top3Value / totalEquity) * 100 : 0;

  const sortedAccounts = [...accounts].sort((a, b) => b.cash_balance - a.cash_balance);
  const positive = sortedAccounts.filter((a) => a.cash_balance > 0);
  const accountPieData = positive.map((a) => ({ name: a.name, value: a.cash_balance }));

  const barTrendData = chartPoints.map((p) => ({
    name: p.month,
    股票: p.total_equity_value,
    現金: Math.max(p.total_cash, 0),
  }));

  return (
    <div className="space-y-4">
      {/* 第一層：走勢 + 配置 */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(260px,0.85fr)]">
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">總資產走勢</h2>
              <div className="panel-note">現金 + 股票堆疊 · 含目前淨值</div>
            </div>
          </div>
          <div className="p-3">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={barTrendData} barCategoryGap="20%">
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={fmtW} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={52} />
                <Tooltip content={<TrendTooltip />} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="股票" stackId="a" fill="#0f766e" radius={[0, 0, 0, 0]} />
                <Bar dataKey="現金" stackId="a" fill="#94a3b8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            {chartPoints.length >= 2 && (
              <p className="mt-1 text-xs text-slate-500">
                較上期{chartPoints[chartPoints.length - 1].total_assets >= chartPoints[chartPoints.length - 2].total_assets ? "增加" : "減少"}{" "}
                {formatTwd(Math.abs(chartPoints[chartPoints.length - 1].total_assets - chartPoints[chartPoints.length - 2].total_assets))}
              </p>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">資產配置</h2>
              <div className="panel-note">股票 / 現金比例</div>
            </div>
          </div>
          <div className="flex flex-col items-center p-4">
            <ResponsiveContainer width="100%" height={170}>
              <PieChart>
                <Pie
                  data={allocData}
                  cx="50%"
                  cy="50%"
                  innerRadius={45}
                  outerRadius={75}
                  paddingAngle={2}
                  dataKey="value"
                  labelLine={false}
                  label={renderPieLabel}
                >
                  {allocData.map((_, i) => (
                    <Cell key={i} fill={ALLOC_COLORS[i % ALLOC_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip content={<PieTooltipContent />} />
              </PieChart>
            </ResponsiveContainer>
            <div className="mt-2 w-full space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded bg-teal-700" />股票</span>
                <strong className="tabular-nums">{formatTwd(totalEquity)} · {equityPct.toFixed(1)}%</strong>
              </div>
              <div className="flex justify-between">
                <span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded bg-slate-400" />現金</span>
                <strong className={`tabular-nums ${totalCash < 0 ? "negative" : ""}`}>
                  {formatTwd(totalCash)} · {(100 - equityPct).toFixed(1)}%
                </strong>
              </div>
              {/* ETF / 個股 已在「持股占比」面板呈現，這裡只留集中度 */}
              <div className="border-t border-slate-100 pt-2 text-xs text-slate-500">
                前三大持股集中度 {concentration.toFixed(0)}%
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 第二層：銀行帳戶 */}
      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">現金帳戶分布</h2>
            <div className="panel-note">錢在哪裡 · 一眼可讀</div>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-500">總現金</div>
            <div className={`text-lg font-extrabold tabular-nums ${totalCash < 0 ? "negative" : ""}`}>
              {formatTwd(totalCash)}
            </div>
          </div>
        </div>
        <div className="grid gap-5 p-4 lg:grid-cols-[160px_minmax(0,1fr)] lg:items-center">
          {/* 固定尺寸盒子：ResponsiveContainer 用 width="100%" 時窄螢幕會被拉成一大片空白 */}
          <div className="mx-auto h-[160px] w-[160px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={accountPieData.length > 0 ? accountPieData : [{ name: "無", value: 1 }]}
                  cx="50%"
                  cy="50%"
                  innerRadius={35}
                  outerRadius={65}
                  paddingAngle={1}
                  dataKey="value"
                >
                  {(accountPieData.length > 0 ? accountPieData : [{ name: "無", value: 1 }]).map((_, i) => (
                    <Cell key={i} fill={accountPieData.length > 0 ? ACCOUNT_COLORS[i % ACCOUNT_COLORS.length] : "#e2e8f0"} />
                  ))}
                </Pie>
                <Tooltip content={<PieTooltipContent />} />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="grid gap-3">
            {sortedAccounts.map((a, i) => {
              const posBase = positive.reduce((s, x) => s + x.cash_balance, 0) || 1;
              const pct = a.cash_balance > 0 ? (a.cash_balance / posBase) * 100 : 0;
              const color = ACCOUNT_COLORS[i % ACCOUNT_COLORS.length];
              return (
                <div key={a.id}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-2 font-semibold">
                      <i className="h-2.5 w-2.5 shrink-0 rounded" style={{ background: a.cash_balance > 0 ? color : "#cbd5e1" }} />
                      <span className="truncate">{a.name}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      <strong className={a.cash_balance < 0 ? "negative" : ""}>{formatTwd(a.cash_balance)}</strong>
                      <span className="ml-2 text-xs text-slate-500">{pct.toFixed(1)}%</span>
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-2 rounded-full" style={{ width: `${Math.min(pct, 100)}%`, background: a.cash_balance > 0 ? color : "#cbd5e1" }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 第三層：損益排行 + 持股占比 */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">賺最多</h2>
              <div className="panel-note">未實現獲利 Top 3</div>
            </div>
          </div>
          <div className="space-y-3 p-4">
            {winners.length === 0 ? (
              <p className="text-sm text-slate-500">目前沒有獲利部位</p>
            ) : (
              winners.map((h) => (
                <div key={h.security_id}>
                  <div className="mb-1 flex justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate">
                      <strong>{h.symbol}</strong> <span className="text-slate-500">{h.name ?? ""}</span>
                    </span>
                    <span className="positive shrink-0 tabular-nums">{formatTwd(h.unrealized_pnl)}</span>
                  </div>
                  <div className="h-2 rounded bg-slate-100">
                    <div className="h-2 rounded bg-red-600" style={{ width: `${(Math.abs(h.unrealized_pnl) / pnlMax) * 100}%` }} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">虧最多</h2>
              <div className="panel-note">拖累績效 Top 3</div>
            </div>
          </div>
          <div className="space-y-3 p-4">
            {losers.length === 0 ? (
              <p className="text-sm text-slate-500">目前沒有虧損部位</p>
            ) : (
              losers.map((h) => (
                <div key={h.security_id}>
                  <div className="mb-1 flex justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate">
                      <strong>{h.symbol}</strong> <span className="text-slate-500">{h.name ?? ""}</span>
                    </span>
                    <span className="negative shrink-0 tabular-nums">{formatTwd(h.unrealized_pnl)}</span>
                  </div>
                  <div className="h-2 rounded bg-slate-100">
                    <div className="h-2 rounded bg-green-600" style={{ width: `${(Math.abs(h.unrealized_pnl) / pnlMax) * 100}%` }} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">持股占比</h2>
              <div className="panel-note">市值集中度 · ETF / 個股</div>
            </div>
          </div>
          <div className="space-y-3 p-4">
            {holdings.slice(0, 5).map((h) => {
              const pct = totalEquity > 0 ? (h.market_value / totalEquity) * 100 : 0;
              return (
                <div key={h.security_id}>
                  <div className="mb-1 flex justify-between gap-2 text-sm">
                    <span className="truncate font-semibold">{h.symbol}</span>
                    <span className="tabular-nums text-slate-600">{pct.toFixed(1)}%</span>
                  </div>
                  <div className="h-2 rounded bg-slate-100">
                    <div className="h-2 rounded bg-teal-700" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
            <div className="border-t border-slate-100 pt-3 text-sm">
              <div className="mb-1.5 flex justify-between">
                <span>ETF</span>
                <strong className="tabular-nums">{formatTwd(etfValue)}</strong>
              </div>
              <div className="flex justify-between">
                <span>個股</span>
                <strong className="tabular-nums">{formatTwd(stockValue)}</strong>
              </div>
              <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-100">
                <div className="h-2 bg-indigo-500" style={{ width: `${etfPct}%` }} />
                <div className="h-2 bg-teal-700" style={{ width: `${100 - etfPct}%` }} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

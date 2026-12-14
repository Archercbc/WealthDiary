"use client";

import {
  Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { formatTwd } from "@/lib/money";
import type { AllocationSlice, SecurityContribution } from "@/services/performance";

const COLORS = ["#0f766e", "#4f46e5", "#b7791f", "#0ea5e9", "#a855f7", "#64748b", "#b42318", "#15803d"];

type Props = {
  allocation: AllocationSlice[];
  industryAllocation: AllocationSlice[];
  etfValue: number;
  stockValue: number;
  contributions: SecurityContribution[];
};

function PieTip({ active, payload }: { active?: boolean; payload?: Array<{ name: string; value: number }> }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg">
      <div className="font-bold">{payload[0].name}</div>
      <div>{formatTwd(payload[0].value)}</div>
    </div>
  );
}

export function PerformanceCharts({ allocation, industryAllocation, etfValue, stockValue, contributions }: Props) {
  const typeData = [
    { name: "ETF", value: Math.max(etfValue, 0) },
    { name: "個股", value: Math.max(stockValue, 0) },
  ].filter((d) => d.value > 0);

  const contribBars = contributions
    .filter((c) => Math.abs(c.period_pnl) >= 1)
    .slice(0, 10)
    .map((c) => ({
      name: c.symbol,
      貢獻: Math.round(c.period_pnl),
    }));

  return (
    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">
      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">個股配置</h2>
            <div className="panel-note">依目前市值</div>
          </div>
        </div>
        <div className="p-3">
          {allocation.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">目前沒有持股</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={allocation} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={40} outerRadius={80} paddingAngle={1}>
                  {allocation.map((_, i) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip content={<PieTip />} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">ETF / 個股</h2>
            <div className="panel-note">類型占比</div>
          </div>
        </div>
        <div className="p-3">
          {typeData.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">目前沒有持股</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={typeData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={40} outerRadius={80} paddingAngle={2}>
                  {typeData.map((_, i) => (
                    <Cell key={i} fill={i === 0 ? "#4f46e5" : "#0f766e"} />
                  ))}
                </Pie>
                <Tooltip content={<PieTip />} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">各股貢獻</h2>
            <div className="panel-note">期間損益 Top 10</div>
          </div>
        </div>
        <div className="p-3">
          {contribBars.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">此區間沒有損益</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={contribBars} layout="vertical" margin={{ left: 8, right: 8 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                <XAxis type="number" tickFormatter={(v) => `${Math.round(v / 1000)}k`} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={48} tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v) => formatTwd(Number(v))} />
                <Bar dataKey="貢獻" radius={[0, 4, 4, 0]}>
                  {contribBars.map((d, i) => (
                    <Cell key={i} fill={d.貢獻 >= 0 ? "#b42318" : "#15803d"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">產業配置</h2>
            <div className="panel-note">手動分類市值</div>
          </div>
        </div>
        <div className="p-3">
          {industryAllocation.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">目前沒有持股</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={industryAllocation} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={40} outerRadius={80} paddingAngle={1}>
                  {industryAllocation.map((_, i) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip content={<PieTip />} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
}

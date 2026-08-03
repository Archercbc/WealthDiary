"use client";

import { formatTwd, formatNumber } from "@/lib/money";
import type { Holding, PricePoint } from "@/services/holdings";
import {
  AreaChart, Area, Tooltip, ResponsiveContainer, YAxis,
} from "recharts";

type Props = {
  holdings: Holding[];
  priceHistory: Record<string, PricePoint[]>;
  onSelectStock?: (securityId: string) => void;
};

function SparkTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: { date: string; price: number } }> }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded border border-slate-200 bg-white px-2 py-1 text-xs shadow-md">
      <div className="text-slate-500">{d.date}</div>
      <div className="font-bold tabular-nums">{formatNumber(d.price, 2)}</div>
    </div>
  );
}

function SparklineChart({ points, color }: { points: PricePoint[]; color: string }) {
  if (points.length < 2) {
    return (
      <div className="flex h-12 w-full items-center justify-center rounded-lg bg-slate-50 text-[11px] text-slate-400">
        等待更多價格資料
      </div>
    );
  }

  const data = points.map((p) => ({ date: p.date, price: p.price }));
  const gradientId = `spark-${color.replace("#", "")}`;

  return (
    <div className="h-14 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 2, bottom: 0, left: 2 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.2} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <YAxis domain={["dataMin", "dataMax"]} hide />
          <Tooltip content={<SparkTooltip />} cursor={{ stroke: "#94a3b8", strokeDasharray: "3 3" }} />
          <Area
            type="monotone"
            dataKey="price"
            stroke={color}
            strokeWidth={2}
            fill={`url(#${gradientId})`}
            dot={false}
            activeDot={{ r: 3, fill: color, strokeWidth: 0 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function priceStatusLabel(h: Holding): { label: string; cls: string } {
  if (!h.price_date) return { label: "無價格", cls: "badge-warn" };
  const d = new Date(h.price_date);
  const now = new Date();
  const diff = (now.getTime() - d.getTime()) / 86400000;
  if (diff > 5) return { label: "價格過期", cls: "badge-warn" };
  if (h.price_source === "manual") return { label: "手動", cls: "" };
  return { label: "已更新", cls: "badge-good" };
}

function sourceLabel(s: string | null): string {
  if (s === "twse") return "TWSE";
  if (s === "tpex") return "TPEx";
  if (s === "notion") return "初始匯入";
  if (s === "manual") return "手動";
  return "—";
}

export function StockCards({ holdings, priceHistory, onSelectStock }: Props) {
  if (holdings.length === 0) {
    return <p className="px-4 py-6 text-center text-sm text-slate-500">目前沒有持股。新增交易後這裡會出現股票卡片。</p>;
  }

  return (
    <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
      {holdings.map((h) => {
        const pts = priceHistory[h.security_id] ?? [];
        const color = h.unrealized_pnl >= 0 ? "#b42318" : "#15803d";
        const status = priceStatusLabel(h);

        return (
          <button
            key={h.security_id}
            type="button"
            onClick={() => onSelectStock?.(h.security_id)}
            className="group relative overflow-hidden rounded-xl border bg-white text-left transition hover:shadow-lg active:scale-[0.99]"
            style={{ borderColor: "var(--line)" }}
          >
            {/* 頭部 */}
            <div className="flex items-start justify-between gap-2 px-4 pt-4">
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-lg font-extrabold">{h.symbol}</span>
                  <span className="text-xs text-slate-500">{h.name ?? "—"}</span>
                </div>
                <div className={`mt-0.5 text-xl font-extrabold tabular-nums ${h.unrealized_pnl >= 0 ? "positive" : "negative"}`}>
                  {h.return_rate >= 0 ? "+" : ""}{(h.return_rate * 100).toFixed(2)}%
                </div>
              </div>
              <span className={`badge text-[10px] ${status.cls}`}>{status.label}</span>
            </div>

            {/* Sparkline */}
            <div className="px-2 py-1">
              <SparklineChart points={pts} color={color} />
            </div>

            {/* 數字區 */}
            <div className="grid grid-cols-3 gap-y-2 border-t border-slate-100 px-4 py-3 text-sm">
              <div>
                <div className="text-[10px] font-medium text-slate-400">現價</div>
                <div className="font-bold tabular-nums">{formatNumber(h.latest_price, 2)}</div>
              </div>
              <div>
                <div className="text-[10px] font-medium text-slate-400">市值</div>
                <div className="font-bold tabular-nums">{formatTwd(h.market_value)}</div>
              </div>
              <div>
                <div className="text-[10px] font-medium text-slate-400">損益</div>
                <div className={`font-bold tabular-nums ${h.unrealized_pnl >= 0 ? "positive" : "negative"}`}>
                  {formatTwd(h.unrealized_pnl)}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-medium text-slate-400">股數</div>
                <div className="tabular-nums">{formatNumber(h.quantity, 0)}</div>
              </div>
              <div>
                <div className="text-[10px] font-medium text-slate-400">均價</div>
                <div className="tabular-nums">{formatNumber(h.average_cost, 2)}</div>
              </div>
              <div>
                <div className="text-[10px] font-medium text-slate-400">來源</div>
                <div className="text-xs">{sourceLabel(h.price_source)}</div>
              </div>
            </div>

            {/* 底部日期 */}
            <div className="flex items-center justify-end gap-1 border-t border-slate-50 bg-slate-50/50 px-4 py-1.5 text-[10px] text-slate-400">
              <span>{h.price_date ?? "—"}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

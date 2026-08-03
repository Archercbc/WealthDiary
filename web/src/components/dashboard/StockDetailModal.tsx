"use client";

import { useState, useEffect } from "react";
import { Modal } from "@/components/ui/Modal";
import { formatTwd, formatNumber } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import type { Holding, PricePoint } from "@/services/holdings";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from "recharts";

type Props = {
  holdings: Holding[];
  priceHistory: Record<string, PricePoint[]>;
  selectedId: string | null;
  onClose: () => void;
};

function DetailTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: { date: string; price: number } }> }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs shadow-lg">
      <div className="text-slate-500">{d.date}</div>
      <div className="font-bold tabular-nums">{formatNumber(d.price, 2)}</div>
    </div>
  );
}

function PriceChart({ points, color }: { points: PricePoint[]; color: string }) {
  if (points.length < 2) return null;
  const data = points.map((p) => ({ date: p.date.slice(5), price: p.price }));

  return (
    <div className="h-32 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
          <defs>
            <linearGradient id="detailGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.15} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
          <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
          <YAxis domain={["dataMin", "dataMax"]} tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={40} />
          <Tooltip content={<DetailTooltip />} cursor={{ stroke: "#94a3b8", strokeDasharray: "3 3" }} />
          <Area
            type="monotone"
            dataKey="price"
            stroke={color}
            strokeWidth={2}
            fill="url(#detailGrad)"
            dot={{ r: 2.5, fill: color, strokeWidth: 0 }}
            activeDot={{ r: 4, fill: color, strokeWidth: 2, stroke: "#fff" }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

type TradeForDetail = {
  id: string;
  trade_date: string;
  side: string;
  quantity: string;
  price: string;
  cash_impact: string;
  reason: string | null;
  account_name: string;
};

export function StockDetailModal({ holdings, priceHistory, selectedId, onClose }: Props) {
  const [trades, setTrades] = useState<TradeForDetail[]>([]);
  const [loading, setLoading] = useState(false);
  const h = holdings.find((x) => x.security_id === selectedId);

  useEffect(() => {
    if (!selectedId) return;
    setLoading(true);
    fetch(`/api/securities/${selectedId}/trades`)
      .then((r) => r.json())
      .then((d) => setTrades(d.trades ?? []))
      .catch(() => setTrades([]))
      .finally(() => setLoading(false));
  }, [selectedId]);

  if (!h) return null;
  const pts = priceHistory[h.security_id] ?? [];
  const color = h.unrealized_pnl >= 0 ? "#b42318" : "#15803d";

  return (
    <Modal open={!!selectedId} title={`${h.symbol} ${h.name ?? ""}`} onClose={onClose}>
      <div className="space-y-4">
        {/* 核心數字 */}
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <span className="text-xs text-slate-500">市值</span>
            <div className="text-lg font-extrabold tabular-nums">{formatTwd(h.market_value)}</div>
          </div>
          <div>
            <span className="text-xs text-slate-500">未實現損益</span>
            <div className={`text-lg font-extrabold tabular-nums ${h.unrealized_pnl >= 0 ? "positive" : "negative"}`}>
              {formatTwd(h.unrealized_pnl)}
            </div>
          </div>
          <div>
            <span className="text-xs text-slate-500">報酬率</span>
            <div className={`font-bold tabular-nums ${h.return_rate >= 0 ? "positive" : "negative"}`}>
              {(h.return_rate * 100).toFixed(2)}%
            </div>
          </div>
          <div>
            <span className="text-xs text-slate-500">均價 / 現價</span>
            <div className="tabular-nums">
              {formatNumber(h.average_cost, 2)} → {formatNumber(h.latest_price, 2)}
            </div>
          </div>
          <div>
            <span className="text-xs text-slate-500">股數</span>
            <div className="tabular-nums">{formatNumber(h.quantity, 0)}</div>
          </div>
          <div>
            <span className="text-xs text-slate-500">價格來源 / 日期</span>
            <div className="text-xs">{h.price_source ?? "—"} · {h.price_date ?? "—"}</div>
          </div>
        </div>

        {/* 價格走勢 */}
        {pts.length >= 2 ? (
          <div>
            <div className="mb-1 text-xs font-bold text-slate-500">歷史價格</div>
            <PriceChart points={pts} color={color} />
          </div>
        ) : (
          <div className="flex items-center justify-center rounded-lg bg-slate-50 py-6 text-xs text-slate-400">
            等待更多價格資料 — 按「更新股價」累積即可顯示走勢圖
          </div>
        )}

        {/* 交易紀錄 */}
        <div>
          <div className="mb-1 text-xs font-bold text-slate-500">交易紀錄</div>
          {loading ? (
            <p className="text-xs text-slate-400">載入中...</p>
          ) : trades.length === 0 ? (
            <p className="text-xs text-slate-400">無交易紀錄</p>
          ) : (
            <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto">
              {trades.map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div>
                    <div className="font-semibold">
                      {t.side === "buy" ? "買入" : "賣出"} {formatNumber(t.quantity, 0)} 股 @ {formatNumber(t.price, 2)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {t.trade_date} · {t.account_name} {t.reason ? `· ${t.reason}` : ""}
                    </div>
                  </div>
                  <div className={`tabular-nums ${Number(t.cash_impact) >= 0 ? "positive" : "negative"}`}>
                    {formatTwd(t.cash_impact)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

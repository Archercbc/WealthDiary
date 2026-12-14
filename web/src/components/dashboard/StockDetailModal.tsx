"use client";

import { useState, useEffect, useRef } from "react";
import { Modal } from "@/components/ui/Modal";
import { formatTwd, formatNumber } from "@/lib/money";
import type { Holding, PricePoint } from "@/services/holdings";
import {
  StockCandleChart,
  type CandleRow,
  type MarkerRow,
  type StockCandleChartHandle,
} from "@/components/dashboard/StockCandleChart";

type Props = {
  holdings: Holding[];
  /** 舊 sparkline 資料，詳情改用日 K，此 prop 僅保留相容 */
  priceHistory?: Record<string, PricePoint[]>;
  selectedId: string | null;
  onClose: () => void;
};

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

const RANGE_OPTIONS = [
  { months: 3, label: "3M" },
  { months: 6, label: "6M" },
  { months: 12, label: "1Y" },
] as const;

export function StockDetailModal({ holdings, selectedId, onClose }: Props) {
  const [trades, setTrades] = useState<TradeForDetail[]>([]);
  const [candles, setCandles] = useState<CandleRow[]>([]);
  const [markers, setMarkers] = useState<MarkerRow[]>([]);
  const [months, setMonths] = useState(6);
  const [loading, setLoading] = useState(false);
  const [chartLoading, setChartLoading] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const chartRef = useRef<StockCandleChartHandle>(null);

  const h = holdings.find((x) => x.security_id === selectedId);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    setLoading(true);
    setChartLoading(true);
    setChartError(null);
    setFocusDate(null);

    fetch(`/api/securities/${selectedId}/trades`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setTrades(d.trades ?? []);
      })
      .catch(() => {
        if (!cancelled) setTrades([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    fetch(`/api/securities/${selectedId}/ohlc?months=${months}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        setCandles(d.candles ?? []);
        setMarkers(d.markers ?? []);
      })
      .catch(() => {
        if (!cancelled) setChartError("無法載入日 K");
      })
      .finally(() => {
        if (!cancelled) setChartLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId, months]);

  async function handleBackfill() {
    if (!selectedId) return;
    setBackfilling(true);
    setChartError(null);
    try {
      const res = await fetch(`/api/securities/${selectedId}/ohlc`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ months }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "回填失敗");

      const ohlc = await fetch(`/api/securities/${selectedId}/ohlc?months=${months}`).then((r) =>
        r.json()
      );
      setCandles(ohlc.candles ?? []);
      setMarkers(ohlc.markers ?? []);
    } catch (e) {
      setChartError(e instanceof Error ? e.message : "回填失敗");
    } finally {
      setBackfilling(false);
    }
  }

  function handleTradeClick(tradeDate: string) {
    setFocusDate(tradeDate);
    chartRef.current?.focusDate(tradeDate);
  }

  if (!h) return null;

  return (
    <Modal open={!!selectedId} title={`${h.symbol} ${h.name ?? ""}`} onClose={onClose}>
      <div className="space-y-4">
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

        <div>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-500">日 K · 成交量 · MA</div>
            <div className="flex items-center gap-1">
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.months}
                  type="button"
                  className={`btn min-h-8 px-2 text-xs ${months === opt.months ? "btn-primary" : ""}`}
                  onClick={() => setMonths(opt.months)}
                  disabled={chartLoading}
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                className="btn min-h-8 px-2.5 text-xs"
                onClick={handleBackfill}
                disabled={backfilling}
              >
                {backfilling ? "抓取中..." : candles.length === 0 ? "載入日 K" : "更新日 K"}
              </button>
            </div>
          </div>
          {chartLoading && candles.length === 0 ? (
            <div className="flex h-[280px] items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-400">
              載入圖表中...
            </div>
          ) : candles.length > 0 ? (
            <div className="relative">
              {backfilling ? (
                <div className="absolute right-2 top-2 z-20 rounded bg-white/90 px-2 py-1 text-[10px] text-slate-500 shadow">
                  背景更新中…
                </div>
              ) : null}
              <StockCandleChart
                ref={chartRef}
                candles={candles}
                markers={markers}
                focusDate={focusDate}
              />
            </div>
          ) : (
            <div className="flex h-[160px] flex-col items-center justify-center gap-2 rounded-lg bg-slate-50 text-xs text-slate-400">
              <span>{chartError ?? "尚無日 K 資料"}</span>
              <span>點「載入日 K」從 TWSE / TPEx 抓近 {months} 個月</span>
            </div>
          )}
          {chartError && candles.length > 0 ? (
            <p className="mt-1 text-xs text-amber-700">{chartError}</p>
          ) : null}
        </div>

        <div>
          <div className="mb-1 text-xs font-bold text-slate-500">
            交易紀錄
            {candles.length > 0 ? <span className="ml-1 font-normal text-slate-400">· 點擊可跳到該日</span> : null}
          </div>
          {loading ? (
            <p className="text-xs text-slate-400">載入中...</p>
          ) : trades.length === 0 ? (
            <p className="text-xs text-slate-400">無交易紀錄</p>
          ) : (
            <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto">
              {trades.map((t) => {
                const active = focusDate === t.trade_date;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleTradeClick(t.trade_date)}
                    className={`flex w-full items-center justify-between gap-2 py-2 text-left text-sm transition hover:bg-slate-50 ${
                      active ? "bg-teal-50" : ""
                    }`}
                  >
                    <div>
                      <div className="font-semibold">
                        <span className={t.side === "buy" ? "positive" : "negative"}>
                          {t.side === "buy" ? "買入" : "賣出"}
                        </span>{" "}
                        {formatNumber(t.quantity, 0)} 股 @ {formatNumber(t.price, 2)}
                      </div>
                      <div className="text-xs text-slate-500">
                        {t.trade_date} · {t.account_name} {t.reason ? `· ${t.reason}` : ""}
                      </div>
                    </div>
                    <div className={`tabular-nums ${Number(t.cash_impact) >= 0 ? "positive" : "negative"}`}>
                      {formatTwd(t.cash_impact)}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

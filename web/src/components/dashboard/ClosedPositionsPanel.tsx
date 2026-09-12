"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import { formatTwd, formatNumber } from "@/lib/money";
import type { ClosedPosition } from "@/services/holdings";
import {
  StockCandleChart,
  type CandleRow,
  type MarkerRow,
  type StockCandleChartHandle,
} from "@/components/dashboard/StockCandleChart";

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

type Props = {
  positions: ClosedPosition[];
};

/**
 * 已結清持股列表 + 詳情。
 * 圖表與單檔股價只在使用者點進某一檔時才抓，不會跟著頂部「更新股價」一起刷。
 */
export function ClosedPositionsPanel({ positions }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = positions.find((p) => p.security_id === selectedId) ?? null;

  if (positions.length === 0) {
    return <div className="px-4 py-6 text-center text-sm text-slate-400">還沒有完全賣出的標的</div>;
  }

  return (
    <>
      <div className="divide-y divide-slate-100">
        {positions.map((c) => (
          <button
            key={c.security_id}
            type="button"
            onClick={() => setSelectedId(c.security_id)}
            className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-left text-sm transition hover:bg-slate-50"
          >
            <div className="min-w-0">
              <div className="font-extrabold">
                {c.symbol} <span className="font-normal text-slate-500">{c.name ?? ""}</span>
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                買進 {c.first_buy_date} → 賣出 {c.last_sell_date} · 持有 {c.holding_days} 天
              </div>
              <div className="mt-0.5 text-xs text-slate-400">
                共買進 {formatNumber(c.total_buy_quantity, 0)} 股 · 投入 {formatTwd(c.total_buy_cost)} · {c.trade_count} 筆交易
                {c.last_sell_reason ? ` · 賣出原因：${c.last_sell_reason}` : ""}
              </div>
            </div>
            <div className="text-right">
              <div className={`font-extrabold tabular-nums ${c.realized_pnl >= 0 ? "positive" : "negative"}`}>
                {formatTwd(c.realized_pnl)}
              </div>
              <div className={`text-xs tabular-nums ${c.realized_pnl >= 0 ? "positive" : "negative"}`}>
                {c.return_rate >= 0 ? "+" : ""}
                {formatNumber(c.return_rate * 100, 1)}%
              </div>
            </div>
          </button>
        ))}
      </div>

      <ClosedPositionModal position={selected} onClose={() => setSelectedId(null)} />
    </>
  );
}

function ClosedPositionModal({
  position,
  onClose,
}: {
  position: ClosedPosition | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [trades, setTrades] = useState<TradeForDetail[]>([]);
  const [candles, setCandles] = useState<CandleRow[]>([]);
  const [markers, setMarkers] = useState<MarkerRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [chartLoading, setChartLoading] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [priceUpdating, setPriceUpdating] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const chartRef = useRef<StockCandleChartHandle>(null);
  const selectedId = position?.security_id ?? null;

  useEffect(() => {
    if (!selectedId) return;
    setLoading(true);
    setChartLoading(true);
    setChartError(null);
    setFocusDate(null);
    setEditingId(null);
    setConfirming(false);
    setCandles([]);
    setMarkers([]);

    fetch(`/api/securities/${selectedId}/trades`)
      .then((r) => r.json())
      .then((d) => setTrades(d.trades ?? []))
      .catch(() => setTrades([]))
      .finally(() => setLoading(false));

    fetch(`/api/securities/${selectedId}/ohlc?limit=120`)
      .then((r) => r.json())
      .then((d) => {
        setCandles(d.candles ?? []);
        setMarkers(d.markers ?? []);
      })
      .catch(() => setChartError("無法載入日 K"))
      .finally(() => setChartLoading(false));
  }, [selectedId]);

  async function reloadChart() {
    if (!selectedId) return;
    const ohlc = await fetch(`/api/securities/${selectedId}/ohlc?limit=120`).then((r) => r.json());
    setCandles(ohlc.candles ?? []);
    setMarkers(ohlc.markers ?? []);
  }

  async function handleBackfill() {
    if (!selectedId) return;
    setBackfilling(true);
    setChartError(null);
    try {
      const res = await fetch(`/api/securities/${selectedId}/ohlc`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ months: 6 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "回填失敗");
      await reloadChart();
    } catch (e) {
      setChartError(e instanceof Error ? e.message : "回填失敗");
    } finally {
      setBackfilling(false);
    }
  }

  async function handleUpdatePrice() {
    if (!selectedId) return;
    setPriceUpdating(true);
    try {
      const res = await fetch("/api/prices/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ security_id: selectedId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "更新失敗");
      setToast(`已更新 ${position?.symbol}：成功 ${data.updated} · 失敗 ${data.failed}`);
      window.setTimeout(() => setToast(null), 4000);
      await reloadChart();
    } catch (e) {
      setChartError(e instanceof Error ? e.message : "更新股價失敗");
    } finally {
      setPriceUpdating(false);
    }
  }

  function startEdit(t: TradeForDetail) {
    setEditingId(t.id);
    setDraft(t.reason ?? "");
    setConfirming(false);
  }

  async function confirmSave() {
    if (!editingId) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/trades/${editingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ reason: draft }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "更新失敗");
      setTrades((prev) =>
        prev.map((t) => (t.id === editingId ? { ...t, reason: draft.trim() || null } : t))
      );
      setEditingId(null);
      setConfirming(false);
      router.refresh();
    } catch (e) {
      setChartError(e instanceof Error ? e.message : "更新原因失敗");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Modal open={!!position} title={position ? `${position.symbol} ${position.name ?? ""}` : ""} onClose={onClose}>
        {position ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <span className="text-xs text-slate-500">已實現損益</span>
                <div className={`text-lg font-extrabold tabular-nums ${position.realized_pnl >= 0 ? "positive" : "negative"}`}>
                  {formatTwd(position.realized_pnl)}
                </div>
              </div>
              <div>
                <span className="text-xs text-slate-500">報酬率</span>
                <div className={`text-lg font-extrabold tabular-nums ${position.return_rate >= 0 ? "positive" : "negative"}`}>
                  {position.return_rate >= 0 ? "+" : ""}
                  {formatNumber(position.return_rate * 100, 1)}%
                </div>
              </div>
              <div>
                <span className="text-xs text-slate-500">買進 → 賣出</span>
                <div className="text-xs">
                  {position.first_buy_date} → {position.last_sell_date}
                </div>
              </div>
              <div>
                <span className="text-xs text-slate-500">持有天數 / 投入</span>
                <div className="text-xs">
                  {position.holding_days} 天 · {formatTwd(position.total_buy_cost)}
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-500">日 K · MA5 / MA20 / MA60</div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn min-h-8 px-2.5 text-xs"
                    onClick={handleUpdatePrice}
                    disabled={priceUpdating}
                  >
                    {priceUpdating ? "更新中..." : "更新此檔股價"}
                  </button>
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
              {chartLoading ? (
                <div className="flex h-[280px] items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-400">
                  載入圖表中...
                </div>
              ) : candles.length > 0 ? (
                <StockCandleChart ref={chartRef} candles={candles} markers={markers} focusDate={focusDate} />
              ) : (
                <div className="flex h-[160px] flex-col items-center justify-center gap-2 rounded-lg bg-slate-50 text-xs text-slate-400">
                  <span>{chartError ?? "尚無日 K 資料"}</span>
                  <span>點「載入日 K」從 TWSE / TPEx 抓近 6 個月</span>
                </div>
              )}
              {chartError && candles.length > 0 ? (
                <p className="mt-1 text-xs text-amber-700">{chartError}</p>
              ) : null}
            </div>

            <div>
              <div className="mb-1 text-xs font-bold text-slate-500">交易與決策原因</div>
              {loading ? (
                <p className="text-xs text-slate-400">載入中...</p>
              ) : trades.length === 0 ? (
                <p className="text-xs text-slate-400">無交易紀錄</p>
              ) : (
                <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
                  {trades.map((t) => {
                    const editing = editingId === t.id;
                    return (
                      <div key={t.id} className="py-2 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            className="min-w-0 text-left"
                            onClick={() => {
                              setFocusDate(t.trade_date);
                              chartRef.current?.focusDate(t.trade_date);
                            }}
                          >
                            <div className="font-semibold">
                              <span className={t.side === "buy" ? "positive" : "negative"}>
                                {t.side === "buy" ? "買入" : "賣出"}
                              </span>{" "}
                              {formatNumber(t.quantity, 0)} 股 @ {formatNumber(t.price, 2)}
                            </div>
                            <div className="text-xs text-slate-500">
                              {t.trade_date} · {t.account_name}
                            </div>
                          </button>
                          <div className="shrink-0 text-right">
                            <div className={`tabular-nums ${Number(t.cash_impact) >= 0 ? "positive" : "negative"}`}>
                              {formatTwd(t.cash_impact)}
                            </div>
                            {!editing ? (
                              <button
                                type="button"
                                className="text-[11px] text-slate-500 underline"
                                onClick={() => startEdit(t)}
                              >
                                {t.side === "sell" ? "編輯賣出原因" : "編輯原因"}
                              </button>
                            ) : null}
                          </div>
                        </div>
                        {!editing && t.reason ? (
                          <p className="mt-1 text-xs text-slate-600">原因：{t.reason}</p>
                        ) : null}
                        {editing ? (
                          <div className="mt-2 grid gap-2">
                            <textarea
                              value={draft}
                              onChange={(e) => {
                                setDraft(e.target.value);
                                setConfirming(false);
                              }}
                              rows={2}
                              className="rounded-lg border px-3 py-2 text-sm"
                              placeholder={t.side === "sell" ? "賣出原因" : "買入原因"}
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                className="btn btn-primary min-h-8 px-3 text-xs"
                                disabled={saving}
                                onClick={() => void confirmSave()}
                              >
                                {saving ? "儲存中..." : confirming ? "確定修改？" : "儲存"}
                              </button>
                              <button
                                type="button"
                                className="btn min-h-8 px-3 text-xs"
                                onClick={() => {
                                  setEditingId(null);
                                  setConfirming(false);
                                }}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      {toast ? (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg bg-slate-900 px-4 py-3 text-white shadow-xl">
          <div className="font-bold">股價更新</div>
          <div className="mt-1 text-sm text-slate-300">{toast}</div>
        </div>
      ) : null}
    </>
  );
}

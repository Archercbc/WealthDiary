"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { PriceUpdateButton } from "@/components/dashboard/PriceUpdateButton";
import { formatTwd } from "@/lib/money";
import type { PriceStatus } from "@/services/prices";

type Option = { id: string; label: string };

type Props = {
  totalAssets: number;
  cashRatio: number;
  equityRatio: number;
  unrealizedPnl: number;
  trendLabel: string;
  trendUp: boolean | null;
  priceStatus: PriceStatus;
  accounts: Option[];
  securities: Option[];
};

export function DashboardToolbar({
  totalAssets,
  cashRatio,
  equityRatio,
  unrealizedPnl,
  trendLabel,
  trendUp,
  priceStatus,
  accounts,
  securities,
}: Props) {
  const router = useRouter();
  const [tradeOpen, setTradeOpen] = useState(false);
  const [flowOpen, setFlowOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const today = new Date().toISOString().slice(0, 10);

  async function submitTrade(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/trades", {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          trade_date: fd.get("trade_date"),
          side: fd.get("side"),
          account_id: fd.get("account_id"),
          security_id: fd.get("security_id"),
          quantity: fd.get("quantity"),
          price: fd.get("price"),
          manual_fee: fd.get("manual_fee") || undefined,
          reason: fd.get("reason") || undefined,
          note: fd.get("note") || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "新增失敗");
      setTradeOpen(false);
      setOkMsg("交易已新增");
      router.refresh();
      window.setTimeout(() => setOkMsg(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "新增失敗");
    } finally {
      setBusy(false);
    }
  }

  async function submitFlow(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/cash-flows", {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          flow_date: fd.get("flow_date"),
          flow_type: fd.get("flow_type"),
          amount: fd.get("amount"),
          from_account_id: fd.get("from_account_id") || undefined,
          to_account_id: fd.get("to_account_id") || undefined,
          note: fd.get("note") || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "新增失敗");
      setFlowOpen(false);
      setOkMsg("資金流已新增");
      router.refresh();
      window.setTimeout(() => setOkMsg(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "新增失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
        <div>
          <div className="text-sm font-extrabold text-teal-700">今日決策中心</div>
          <h1 className="mt-1 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">
            {formatTwd(totalAssets)}
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            現金 {(cashRatio * 100).toFixed(1)}% · 股票 {(equityRatio * 100).toFixed(1)}% · 未實現{" "}
            <span className={unrealizedPnl >= 0 ? "positive" : "negative"}>{formatTwd(unrealizedPnl)}</span>
          </p>
          <p className={`mt-1 text-sm font-semibold ${trendUp === null ? "text-slate-500" : trendUp ? "positive" : "negative"}`}>
            {trendLabel}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              className="btn"
              type="button"
              onClick={() => {
                setError(null);
                setTradeOpen(true);
              }}
            >
              新增交易
            </button>
            <button
              className="btn"
              type="button"
              onClick={() => {
                setError(null);
                setFlowOpen(true);
              }}
            >
              新增資金流
            </button>
          </div>
        </div>

        <PriceUpdateButton initialStatus={priceStatus} />
      </section>

      {okMsg ? (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-xl">
          {okMsg}
        </div>
      ) : null}

      <Modal open={tradeOpen} title="新增交易" onClose={() => setTradeOpen(false)}>
        <form onSubmit={submitTrade} className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">日期</span>
            <input name="trade_date" type="date" required defaultValue={today} className="rounded-lg border px-3 py-2" />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">方向</span>
            <select name="side" required className="rounded-lg border px-3 py-2">
              <option value="buy">買入</option>
              <option value="sell">賣出</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">帳戶</span>
            <select name="account_id" required className="rounded-lg border px-3 py-2">
              <option value="">選擇帳戶</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">股票</span>
            <select name="security_id" required className="rounded-lg border px-3 py-2">
              <option value="">選擇股票</option>
              {securities.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-sm">
              <span className="font-bold text-slate-600">股數</span>
              <input name="quantity" type="number" step="1" min="0.0001" required className="rounded-lg border px-3 py-2" />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-bold text-slate-600">單價</span>
              <input name="price" type="number" step="0.01" min="0.0001" required className="rounded-lg border px-3 py-2" />
            </label>
          </div>
          <input name="manual_fee" type="number" step="1" placeholder="手續費（選填）" className="rounded-lg border px-3 py-2" />
          <input name="reason" placeholder="決策原因" className="rounded-lg border px-3 py-2" />
          <textarea name="note" placeholder="交易日記（選填）" rows={2} className="rounded-lg border px-3 py-2" />
          {error ? <p className="text-sm text-red-700">{error}</p> : null}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "儲存中..." : "儲存交易"}
          </button>
        </form>
      </Modal>

      <Modal open={flowOpen} title="新增資金流" onClose={() => setFlowOpen(false)}>
        <form onSubmit={submitFlow} className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">日期</span>
            <input name="flow_date" type="date" required defaultValue={today} className="rounded-lg border px-3 py-2" />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">類型</span>
            <select name="flow_type" required className="rounded-lg border px-3 py-2">
              <option value="deposit">入金</option>
              <option value="withdrawal">提領</option>
              <option value="transfer">轉帳</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">金額</span>
            <input name="amount" type="number" step="1" min="0" required className="rounded-lg border px-3 py-2" />
          </label>
          <select name="from_account_id" className="rounded-lg border px-3 py-2">
            <option value="">轉出帳戶（提領/轉帳）</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <select name="to_account_id" className="rounded-lg border px-3 py-2">
            <option value="">轉入帳戶（入金/轉帳）</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <input name="note" placeholder="備註" className="rounded-lg border px-3 py-2" />
          {error ? <p className="text-sm text-red-700">{error}</p> : null}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "儲存中..." : "儲存資金流"}
          </button>
        </form>
      </Modal>
    </>
  );
}

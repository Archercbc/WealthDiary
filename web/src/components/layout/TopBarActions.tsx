"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { PriceUpdateButton } from "@/components/dashboard/PriceUpdateButton";
import { formatNumber } from "@/lib/money";

type AccountOption = { id: string; name: string };
type SecurityOption = { id: string; symbol: string; name: string | null; security_type: string };
type SellableOption = { security_id: string; symbol: string; name: string | null; quantity: number };

type FormOptions = {
  accounts: AccountOption[];
  securities: SecurityOption[];
  sellable: SellableOption[];
};

/**
 * 新增交易 / 新增資金流 / 更新股價 —— 全站最常用的三個動作，放在頂部 nav。
 *
 * 選項資料只在使用者真的打開 modal 時才抓一次並快取在 state，
 * 否則每次換頁都要多付 accounts + securities + holdings 的查詢成本。
 */
export function TopBarActions() {
  const router = useRouter();
  const pathname = usePathname();
  // 記帳頁的主動作是「記一筆」，手機上不要再跟股票的三顆按鈕搶位置
  const hideStockOnMobile = pathname.startsWith("/ledger");
  const [tradeOpen, setTradeOpen] = useState(false);
  const [flowOpen, setFlowOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const [options, setOptions] = useState<FormOptions | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [side, setSide] = useState<"buy" | "sell">("buy");

  const today = new Date().toISOString().slice(0, 10);

  const loadOptions = useCallback(async () => {
    if (options || optionsLoading) return;
    setOptionsLoading(true);
    try {
      const res = await fetch("/api/form-options");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "讀取選項失敗");
      setOptions(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "讀取選項失敗");
    } finally {
      setOptionsLoading(false);
    }
  }, [options, optionsLoading]);

  function openTrade() {
    setError(null);
    setSide("buy");
    setTradeOpen(true);
    void loadOptions();
  }

  function openFlow() {
    setError(null);
    setFlowOpen(true);
    void loadOptions();
  }

  function succeed(message: string) {
    setOkMsg(message);
    // 新增交易會改變持股，快取的選項要作廢
    setOptions(null);
    router.refresh();
    window.setTimeout(() => setOkMsg(null), 3000);
  }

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
          side,
          account_id: fd.get("account_id"),
          // 買入送代號與名稱（新標的由後端建立），賣出送既有持股的 id
          security_id: side === "sell" ? fd.get("security_id") : undefined,
          symbol: side === "buy" ? fd.get("symbol") : undefined,
          name: side === "buy" ? fd.get("name") || undefined : undefined,
          security_type: side === "buy" ? fd.get("security_type") : undefined,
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
      succeed("交易已新增");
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
      succeed("資金流已新增");
    } catch (err) {
      setError(err instanceof Error ? err.message : "新增失敗");
    } finally {
      setBusy(false);
    }
  }

  const accounts = options?.accounts ?? [];
  const sellable = options?.sellable ?? [];

  return (
    <>
      {/* 手機版省略「新增」二字，否則三顆按鈕在窄螢幕會擠爆 header */}
      <div className={`${hideStockOnMobile ? "hidden lg:flex" : "flex"} shrink-0 items-center gap-2`}>
        <button className="btn btn-primary min-h-9 shrink-0 px-2.5 text-sm" type="button" onClick={openTrade}>
          {/* 兩個完整標籤互相切換，不要拆字：.btn 有 gap-2，拆成兩個項目中間會多出空隙 */}
          <span className="hidden sm:inline">新增交易</span>
          <span className="sm:hidden">交易</span>
        </button>
        <button className="btn min-h-9 shrink-0 px-2.5 text-sm" type="button" onClick={openFlow}>
          <span className="hidden sm:inline">新增資金流</span>
          <span className="sm:hidden">資金流</span>
        </button>
        <PriceUpdateButton />
      </div>

      {okMsg ? (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-xl">
          {okMsg}
        </div>
      ) : null}

      <Modal open={tradeOpen} title="新增交易" onClose={() => setTradeOpen(false)}>
        <form onSubmit={submitTrade} className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-sm">
              <span className="font-bold text-slate-600">日期</span>
              <input name="trade_date" type="date" required defaultValue={today} className="rounded-lg border px-3 py-2" />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-bold text-slate-600">方向</span>
              <select
                name="side"
                required
                value={side}
                onChange={(e) => setSide(e.target.value === "sell" ? "sell" : "buy")}
                className="rounded-lg border px-3 py-2"
              >
                <option value="buy">買入</option>
                <option value="sell">賣出</option>
              </select>
            </label>
          </div>

          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">帳戶</span>
            <select name="account_id" required className="rounded-lg border px-3 py-2" disabled={optionsLoading}>
              <option value="">{optionsLoading ? "載入中..." : "選擇帳戶"}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>

          {side === "buy" ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1 text-sm">
                  <span className="font-bold text-slate-600">股票代號</span>
                  {/* 已有的標的用 datalist 補完，輸入新代號則由後端建立主檔 */}
                  <input
                    name="symbol"
                    list="known-symbols"
                    required
                    placeholder="2338"
                    className="rounded-lg border px-3 py-2"
                  />
                  <datalist id="known-symbols">
                    {(options?.securities ?? []).map((s) => (
                      <option key={s.id} value={s.symbol}>
                        {s.name ?? ""}
                      </option>
                    ))}
                  </datalist>
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="font-bold text-slate-600">名稱</span>
                  <input name="name" placeholder="光罩" className="rounded-lg border px-3 py-2" />
                </label>
              </div>
              <label className="grid gap-1 text-sm">
                <span className="font-bold text-slate-600">類型</span>
                <select name="security_type" className="rounded-lg border px-3 py-2" defaultValue="個股">
                  <option value="個股">個股</option>
                  <option value="ETF">ETF</option>
                </select>
              </label>
            </>
          ) : (
            <label className="grid gap-1 text-sm">
              <span className="font-bold text-slate-600">股票</span>
              {/* 賣出只列出目前還有持股的標的 */}
              <select name="security_id" required className="rounded-lg border px-3 py-2" disabled={optionsLoading}>
                <option value="">
                  {optionsLoading ? "載入中..." : sellable.length === 0 ? "目前沒有可賣出的持股" : "選擇持有中的股票"}
                </option>
                {sellable.map((h) => (
                  <option key={h.security_id} value={h.security_id}>
                    {h.symbol} {h.name ?? ""}（持有 {formatNumber(h.quantity, 0)} 股）
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-sm">
              <span className="font-bold text-slate-600">股數</span>
              {/* min 必須是 step 的整數倍，否則 7 會被判定無效（最接近變成 6.0001 / 7.0001） */}
              <input name="quantity" type="number" step="1" min="1" required className="rounded-lg border px-3 py-2" />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-bold text-slate-600">單價</span>
              {/* min 必須是 step 的整數倍，否則 218 會被判定無效 */}
              <input name="price" type="number" step="0.01" min="0.01" required className="rounded-lg border px-3 py-2" />
            </label>
          </div>

          <input name="manual_fee" type="number" step="1" min="0" placeholder="手續費（選填）" className="rounded-lg border px-3 py-2" />
          <input name="reason" placeholder={side === "sell" ? "賣出原因" : "買入原因"} className="rounded-lg border px-3 py-2" />
          <textarea name="note" placeholder="交易日記（選填）" rows={2} className="rounded-lg border px-3 py-2" />

          {error ? <p className="text-sm text-red-700">{error}</p> : null}
          <button type="submit" className="btn btn-primary" disabled={busy || optionsLoading}>
            {busy ? "儲存中..." : "儲存交易"}
          </button>
        </form>
      </Modal>

      <Modal open={flowOpen} title="新增資金流" onClose={() => setFlowOpen(false)}>
        <form onSubmit={submitFlow} className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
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
          </div>
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">金額</span>
            <input name="amount" type="number" step="1" min="0" required className="rounded-lg border px-3 py-2" />
          </label>
          <select name="from_account_id" className="rounded-lg border px-3 py-2" disabled={optionsLoading}>
            <option value="">轉出帳戶（提領/轉帳）</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select name="to_account_id" className="rounded-lg border px-3 py-2" disabled={optionsLoading}>
            <option value="">轉入帳戶（入金/轉帳）</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <input name="note" placeholder="備註" className="rounded-lg border px-3 py-2" />
          {error ? <p className="text-sm text-red-700">{error}</p> : null}
          <button type="submit" className="btn btn-primary" disabled={busy || optionsLoading}>
            {busy ? "儲存中..." : "儲存資金流"}
          </button>
        </form>
      </Modal>
    </>
  );
}

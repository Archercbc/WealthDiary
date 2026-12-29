"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import { QuickEntry } from "@/components/ledger/QuickEntry";
import { formatNumber } from "@/lib/money";
import type { LedgerAccount, LedgerTemplate } from "@/services/ledger";

type AccountOption = { id: string; name: string; shared_with?: string | null };
type SecurityOption = { id: string; symbol: string; name: string | null; security_type: string };
type SellableOption = { security_id: string; symbol: string; name: string | null; quantity: number };

type FormOptions = {
  accounts: AccountOption[];
  /** 資金流可選股票帳戶與現金錢包 */
  flow_accounts?: AccountOption[];
  securities: SecurityOption[];
  sellable: SellableOption[];
};

type LedgerOptions = {
  accounts: LedgerAccount[];
  templates: LedgerTemplate[];
  default_account_id: string | null;
};

type QuickActionsValue = {
  openLedger: () => void;
  openTrade: () => void;
  openFlow: () => void;
};

const QuickActionsContext = createContext<QuickActionsValue | null>(null);

function taipeiToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function useQuickActions() {
  const ctx = useContext(QuickActionsContext);
  if (!ctx) throw new Error("useQuickActions 必須包在 QuickActionsProvider 裡");
  return ctx;
}

/**
 * 全站快捷動作：記一筆 / 新增交易 / 新增資金流。
 * 選項只在第一次打開對應 modal 時才抓，避免每次換頁多付查詢成本。
 */
export function QuickActionsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [tradeOpen, setTradeOpen] = useState(false);
  const [flowOpen, setFlowOpen] = useState(false);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const [options, setOptions] = useState<FormOptions | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [side, setSide] = useState<"buy" | "sell">("buy");

  const [ledgerOptions, setLedgerOptions] = useState<LedgerOptions | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  const today = taipeiToday();
  const tradeToday = new Date().toISOString().slice(0, 10);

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

  const loadLedgerOptions = useCallback(async () => {
    if (ledgerOptions || ledgerLoading) return;
    setLedgerLoading(true);
    setLedgerError(null);
    try {
      const res = await fetch("/api/ledger/options");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "讀取記帳選項失敗");
      setLedgerOptions(data);
    } catch (err) {
      setLedgerError(err instanceof Error ? err.message : "讀取記帳選項失敗");
    } finally {
      setLedgerLoading(false);
    }
  }, [ledgerOptions, ledgerLoading]);

  const openTrade = useCallback(() => {
    setError(null);
    setSide("buy");
    setTradeOpen(true);
    void loadOptions();
  }, [loadOptions]);

  const openFlow = useCallback(() => {
    setError(null);
    setFlowOpen(true);
    void loadOptions();
  }, [loadOptions]);

  const openLedger = useCallback(() => {
    setLedgerError(null);
    setLedgerOpen(true);
    void loadLedgerOptions();
  }, [loadLedgerOptions]);

  function succeed(message: string) {
    setOkMsg(message);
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
          for_shared_owner: fd.get("for_shared_owner") === "on",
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
  // 資金流含現金錢包；舊回應沒有 flow_accounts 時退回股票帳戶
  const flowAccounts = options?.flow_accounts ?? accounts;
  const sellable = options?.sellable ?? [];
  const sharedOwners = [...new Set(flowAccounts.map((a) => a.shared_with).filter((v): v is string => !!v))];

  return (
    <QuickActionsContext.Provider value={{ openLedger, openTrade, openFlow }}>
      {children}

      {okMsg ? (
        <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-50 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-xl lg:bottom-5 lg:right-5">
          {okMsg}
        </div>
      ) : null}

      <Modal
        open={ledgerOpen}
        title="記一筆"
        onClose={() => setLedgerOpen(false)}
      >
        {ledgerLoading && !ledgerOptions ? (
          <div className="py-6 text-center text-sm text-slate-500">載入中...</div>
        ) : ledgerError && !ledgerOptions ? (
          <div className="text-sm font-bold text-red-700">{ledgerError}</div>
        ) : ledgerOptions ? (
          <QuickEntry
            accounts={ledgerOptions.accounts}
            templates={ledgerOptions.templates}
            defaultAccountId={ledgerOptions.default_account_id}
            today={today}
            embedded
            autoFocus
            onSaved={() => {
              setLedgerOpen(false);
              setLedgerOptions(null);
            }}
          />
        ) : null}
      </Modal>

      <Modal open={tradeOpen} title="新增交易" onClose={() => setTradeOpen(false)}>
        <form onSubmit={submitTrade} className="grid min-w-0 gap-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="grid min-w-0 gap-1 text-sm">
              <span className="font-bold text-slate-600">日期</span>
              <input name="trade_date" type="date" required defaultValue={tradeToday} className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" />
            </label>
            <label className="grid min-w-0 gap-1 text-sm">
              <span className="font-bold text-slate-600">方向</span>
              <select
                name="side"
                required
                value={side}
                onChange={(e) => setSide(e.target.value === "sell" ? "sell" : "buy")}
                className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base"
              >
                <option value="buy">買入</option>
                <option value="sell">賣出</option>
              </select>
            </label>
          </div>

          <label className="grid min-w-0 gap-1 text-sm">
            <span className="font-bold text-slate-600">帳戶</span>
            <select name="account_id" required className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" disabled={optionsLoading}>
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
                <label className="grid min-w-0 gap-1 text-sm">
                  <span className="font-bold text-slate-600">股票代號</span>
                  <input
                    name="symbol"
                    list="known-symbols"
                    required
                    placeholder="2338"
                    className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base"
                  />
                  <datalist id="known-symbols">
                    {(options?.securities ?? []).map((s) => (
                      <option key={s.id} value={s.symbol}>
                        {s.name ?? ""}
                      </option>
                    ))}
                  </datalist>
                </label>
                <label className="grid min-w-0 gap-1 text-sm">
                  <span className="font-bold text-slate-600">名稱</span>
                  <input name="name" placeholder="光罩" className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" />
                </label>
              </div>
              <label className="grid min-w-0 gap-1 text-sm">
                <span className="font-bold text-slate-600">類型</span>
                <select name="security_type" className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" defaultValue="個股">
                  <option value="個股">個股</option>
                  <option value="ETF">ETF</option>
                </select>
              </label>
            </>
          ) : (
            <label className="grid min-w-0 gap-1 text-sm">
              <span className="font-bold text-slate-600">股票</span>
              <select name="security_id" required className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" disabled={optionsLoading}>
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
            <label className="grid min-w-0 gap-1 text-sm">
              <span className="font-bold text-slate-600">股數</span>
              <input name="quantity" type="number" step="1" min="1" required className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" />
            </label>
            <label className="grid min-w-0 gap-1 text-sm">
              <span className="font-bold text-slate-600">單價</span>
              <input name="price" type="number" step="0.01" min="0.01" required className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" />
            </label>
          </div>

          <input name="manual_fee" type="number" step="1" min="0" placeholder="手續費（選填）" className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" />
          <input name="reason" placeholder={side === "sell" ? "賣出原因" : "買入原因"} className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" />
          <textarea name="note" placeholder="交易日記（選填）" rows={2} className="w-full min-w-0 rounded-lg border px-3 py-2 text-base" />

          {error ? <div className="text-sm text-red-700">{error}</div> : null}
          <button type="submit" className="btn btn-primary min-h-11" disabled={busy || optionsLoading}>
            {busy ? "儲存中..." : "儲存交易"}
          </button>
        </form>
      </Modal>

      <Modal open={flowOpen} title="新增資金流" onClose={() => setFlowOpen(false)}>
        <form onSubmit={submitFlow} className="grid min-w-0 gap-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="grid min-w-0 gap-1 text-sm">
              <span className="font-bold text-slate-600">日期</span>
              <input name="flow_date" type="date" required defaultValue={tradeToday} className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" />
            </label>
            <label className="grid min-w-0 gap-1 text-sm">
              <span className="font-bold text-slate-600">類型</span>
              <select name="flow_type" required className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base">
                <option value="deposit">入金</option>
                <option value="withdrawal">提領</option>
                <option value="transfer">轉帳</option>
              </select>
            </label>
          </div>
          <label className="grid min-w-0 gap-1 text-sm">
            <span className="font-bold text-slate-600">金額</span>
            <input name="amount" type="number" step="1" min="0" required className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" />
          </label>
          <select name="from_account_id" className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" disabled={optionsLoading}>
            <option value="">轉出帳戶（提領/轉帳）</option>
            {flowAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select name="to_account_id" className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" disabled={optionsLoading}>
            <option value="">轉入帳戶（入金/轉帳）</option>
            {flowAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <input name="note" placeholder="備註" className="min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 text-base" />
          {sharedOwners.length > 0 ? (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input name="for_shared_owner" type="checkbox" className="h-4 w-4" />
              <span>
                這筆是{sharedOwners.join("／")}的錢
                <span className="ml-1 text-xs text-slate-500">（共同戶用；轉到我的帳戶後算我的資產）</span>
              </span>
            </label>
          ) : null}
          {error ? <div className="text-sm text-red-700">{error}</div> : null}
          <button type="submit" className="btn btn-primary min-h-11" disabled={busy || optionsLoading}>
            {busy ? "儲存中..." : "儲存資金流"}
          </button>
        </form>
      </Modal>
    </QuickActionsContext.Provider>
  );
}

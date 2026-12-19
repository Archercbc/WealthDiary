"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AccountDetailModal } from "@/components/dashboard/AccountDetailModal";
import { Modal } from "@/components/ui/Modal";
import { formatTwd } from "@/lib/money";

const COLORS = ["#0f766e", "#4f46e5", "#b7791f", "#64748b", "#0ea5e9"];

const PAY_KINDS = [
  { value: "cash", label: "現金" },
  { value: "bank", label: "銀行" },
  { value: "credit_card", label: "信用卡" },
  { value: "e_wallet", label: "電子錢包" },
] as const;

type PayKind = (typeof PAY_KINDS)[number]["value"];

export type CashAccount = {
  id: string;
  name: string;
  institution: string | null;
  account_type: string;
  /** 我的部分；共用帳戶已扣掉共用人的份額 */
  cash_balance: number;
  /** 銀行實際餘額（含共用人的錢） */
  bank_balance?: number;
  shared_with?: string | null;
  shared_balance?: number;
  pay_kind?: PayKind | null;
  is_default_payment?: boolean;
  statement_day?: number | null;
  due_day?: number | null;
  use_for_stock?: boolean;
  use_for_ledger?: boolean;
};

type Props = {
  accounts: CashAccount[];
  totalCash: number;
};

function payKindLabel(kind: PayKind | null | undefined) {
  return PAY_KINDS.find((item) => item.value === kind)?.label ?? "";
}

export function CashAccountCards({ accounts, totalCash }: Props) {
  const router = useRouter();
  const [selected, setSelected] = useState<CashAccount | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forStock, setForStock] = useState(true);
  const [forLedger, setForLedger] = useState(false);
  const [payKind, setPayKind] = useState<PayKind>("bank");
  const [isDefault, setIsDefault] = useState(false);

  const sorted = [...accounts].sort((a, b) => b.cash_balance - a.cash_balance);
  const positive = sorted.filter((a) => a.cash_balance > 0);
  const posBase = positive.reduce((s, a) => s + a.cash_balance, 0) || 1;

  let cursor = 0;
  const stops = positive.map((a, i) => {
    const start = cursor;
    cursor += (a.cash_balance / posBase) * 100;
    return { ...a, start, end: cursor, color: COLORS[i % COLORS.length] };
  });

  function openAdd() {
    setError(null);
    setForStock(true);
    setForLedger(false);
    setPayKind("bank");
    setIsDefault(false);
    setAddOpen(true);
  }

  async function submitAccount(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    const typed = String(fd.get("account_type") || "").trim();
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          name: fd.get("name"),
          institution: fd.get("institution") || undefined,
          account_type: typed || undefined,
          initial_cash: fd.get("initial_cash") || 0,
          note: fd.get("note") || undefined,
          use_for_stock: forStock,
          use_for_ledger: forLedger,
          pay_kind: forLedger ? payKind : null,
          is_default_payment: forLedger && isDefault,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "新增失敗");
      setAddOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "新增失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">帳戶餘額</h2>
              <div className="panel-note">點擊設定用途與付款方式</div>
            </div>
            <button type="button" className="btn min-h-11 px-3 text-sm lg:min-h-9" onClick={openAdd}>
              新增帳戶
            </button>
          </div>
          <div className="grid gap-2.5 p-3 sm:grid-cols-2">
            {sorted.map((a, i) => {
              const pct = posBase > 0 && a.cash_balance > 0 ? (a.cash_balance / posBase) * 100 : 0;
              const color = COLORS[i % COLORS.length];
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelected(a)}
                  className="group rounded-lg border bg-white p-4 text-left transition hover:shadow-lg"
                  style={{ borderColor: "var(--line)" }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-extrabold">{a.name}</div>
                      <div className="text-xs text-slate-500">{a.institution ?? "—"} · {a.account_type}</div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {a.use_for_stock !== false ? <span className="badge">股票</span> : <span className="badge">非股票</span>}
                        {a.use_for_ledger ? <span className="badge">記帳</span> : <span className="badge">未記帳</span>}
                        {a.is_default_payment ? <span className="badge badge-good">預設付款</span> : null}
                        {a.pay_kind === "credit_card" ? <span className="badge badge-warn">信用卡（家人支付）</span> : null}
                      </div>
                    </div>
                    <i className="mt-1 h-3 w-3 shrink-0 rounded" style={{ background: a.cash_balance > 0 ? color : "#cbd5e1" }} />
                  </div>
                  <div className={`mt-2 text-lg font-extrabold tabular-nums ${a.cash_balance < 0 ? "negative" : ""}`}>
                    {formatTwd(a.cash_balance)}
                  </div>
                  {a.shared_with ? (
                    <div className="text-xs text-slate-500 tabular-nums">
                      銀行 {formatTwd(a.bank_balance ?? 0)} · {a.shared_with} {formatTwd(a.shared_balance ?? 0)}
                    </div>
                  ) : null}
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-1.5 rounded-full" style={{ width: `${Math.min(pct, 100)}%`, background: a.cash_balance > 0 ? color : "#cbd5e1" }} />
                  </div>
                  <div className="mt-1 text-xs text-slate-500">{pct.toFixed(1)}%</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">資金分布</h2>
              <div className="panel-note">僅正餘額</div>
            </div>
          </div>
          <div className="p-4">
            {/* 用 grid 置中，不能用 margin：外層無 padding/border 會讓子層 margin 崩塌，圓心會被擠到圓環頂端 */}
            <div
              className="mx-auto grid h-[140px] w-[140px] place-items-center rounded-full"
              style={{
                background:
                  stops.length > 0
                    ? `conic-gradient(${stops.map((s) => `${s.color} ${s.start}% ${s.end}%`).join(", ")})`
                    : "#e2e8f0",
              }}
            >
              <div className="flex h-[76px] w-[76px] flex-col items-center justify-center rounded-full border border-slate-200 bg-white text-center">
                <span className="text-[11px] text-slate-500">總現金</span>
                <strong className={`text-xs tabular-nums ${totalCash < 0 ? "negative" : ""}`}>{formatTwd(totalCash)}</strong>
              </div>
            </div>
            <div className="mt-4 grid gap-2 text-sm">
              {stops.map((a) => (
                <div key={a.id} className="flex justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <i className="inline-block h-2.5 w-2.5 rounded" style={{ background: a.color }} />
                    <span className="truncate">{a.name}</span>
                  </span>
                  <strong className="tabular-nums">
                    {formatTwd(a.cash_balance)} · {((a.cash_balance / posBase) * 100).toFixed(1)}%
                  </strong>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <AccountDetailModal account={selected} onClose={() => setSelected(null)} />

      <Modal open={addOpen} title="新增帳戶" onClose={() => setAddOpen(false)}>
        <form onSubmit={submitAccount} className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">帳戶名稱</span>
            <input name="name" required className="min-h-11 rounded-lg border px-3 py-2 text-base" />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">金融機構</span>
            <input name="institution" className="min-h-11 rounded-lg border px-3 py-2 text-base" />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">帳戶類別（選填）</span>
            <input
              name="account_type"
              placeholder={forLedger ? payKindLabel(payKind) : "股票交割戶"}
              className="min-h-11 rounded-lg border px-3 py-2 text-base"
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-bold text-slate-600">期初現金</span>
            <input name="initial_cash" type="number" step="1" defaultValue={0} className="min-h-11 rounded-lg border px-3 py-2 text-base" />
          </label>
          <div className="grid gap-1">
            <span className="text-sm font-bold text-slate-600">用途</span>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={`btn min-h-11 ${forStock ? "btn-primary" : ""}`} onClick={() => setForStock((v) => !v)}>
                股票
              </button>
              <button type="button" className={`btn min-h-11 ${forLedger ? "btn-primary" : ""}`} onClick={() => setForLedger((v) => !v)}>
                生活記帳
              </button>
            </div>
          </div>
          {forLedger ? (
            <>
              <div className="grid gap-1">
                <span className="text-sm font-bold text-slate-600">付款方式</span>
                <div className="grid grid-cols-2 gap-2">
                  {PAY_KINDS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`btn min-h-11 px-2 text-sm ${payKind === item.value ? "btn-primary" : ""}`}
                      onClick={() => setPayKind(item.value)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {payKind === "credit_card" ? (
                  <span className="text-xs text-slate-500">家人支付，只記金額不扣餘額</span>
                ) : null}
              </div>
              <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
                <input type="checkbox" className="h-5 w-5" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
                設為預設付款
              </label>
            </>
          ) : null}
          <input name="note" placeholder="備註（選填）" className="min-h-11 rounded-lg border px-3 py-2 text-base" />
          {error ? <div className="text-sm text-red-700">{error}</div> : null}
          <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>
            {busy ? "儲存中..." : "儲存帳戶"}
          </button>
        </form>
      </Modal>
    </>
  );
}

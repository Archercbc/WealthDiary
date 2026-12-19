"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import { formatTwd } from "@/lib/money";
import type { CashAccount } from "@/components/dashboard/CashAccountCards";

type FlowItem = { id: string; flow_date: string; flow_type: string; amount: string; title: string | null };
type TradeItem = { id: string; trade_date: string; side: string; symbol: string; quantity: string; cash_impact: string };

type Props = {
  account: CashAccount | null;
  onClose: () => void;
};

const flowLabels: Record<string, string> = { transfer: "轉帳", deposit: "入金", withdrawal: "提領" };

const PAY_KINDS = [
  { value: "cash", label: "現金" },
  { value: "bank", label: "銀行" },
  { value: "credit_card", label: "信用卡" },
  { value: "e_wallet", label: "電子錢包" },
] as const;

type PayKind = (typeof PAY_KINDS)[number]["value"];

export function AccountDetailModal({ account, onClose }: Props) {
  const router = useRouter();
  const [flows, setFlows] = useState<FlowItem[]>([]);
  const [trades, setTrades] = useState<TradeItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [forStock, setForStock] = useState(true);
  const [forLedger, setForLedger] = useState(false);
  const [payKind, setPayKind] = useState<PayKind>("bank");
  const [isDefault, setIsDefault] = useState(false);
  const [statementDay, setStatementDay] = useState("");
  const [dueDay, setDueDay] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    if (!account) return;
    setForStock(account.use_for_stock !== false);
    setForLedger(account.use_for_ledger === true);
    setPayKind(account.pay_kind ?? "bank");
    setIsDefault(account.is_default_payment === true);
    setStatementDay(account.statement_day == null ? "" : String(account.statement_day));
    setDueDay(account.due_day == null ? "" : String(account.due_day));
    setError(null);
    setOk(false);
    setLoading(true);
    fetch(`/api/accounts/${account.id}/detail`)
      .then((r) => r.json())
      .then((d) => {
        setFlows(d.flows ?? []);
        setTrades(d.trades ?? []);
      })
      .catch(() => {
        setFlows([]);
        setTrades([]);
      })
      .finally(() => setLoading(false));
  }, [account]);

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!account) return;
    setBusy(true);
    setError(null);
    setOk(false);
    try {
      const res = await fetch(`/api/ledger/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          use_for_stock: forStock,
          use_for_ledger: forLedger,
          pay_kind: forLedger ? payKind : account.pay_kind ?? null,
          is_default_payment: forLedger && isDefault,
          statement_day: payKind === "credit_card" && statementDay ? Number(statementDay) : null,
          due_day: payKind === "credit_card" && dueDay ? Number(dueDay) : null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "儲存失敗");
      setOk(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "儲存失敗");
    } finally {
      setBusy(false);
    }
  }

  if (!account) return null;

  return (
    <Modal open={!!account} title={account.name} onClose={onClose}>
      <div className="min-w-0 space-y-4">
        <div className="grid min-w-0 grid-cols-2 gap-3 text-sm">
          <div className="min-w-0">
            <span className="text-xs text-slate-500">{account.shared_with ? "我的餘額" : "餘額"}</span>
            <div className={`text-lg font-extrabold tabular-nums ${account.cash_balance < 0 ? "negative" : ""}`}>
              {formatTwd(account.cash_balance)}
            </div>
          </div>
          {account.shared_with ? (
            <>
              <div className="min-w-0">
                <span className="text-xs text-slate-500">銀行實際餘額</span>
                <div className="font-semibold tabular-nums">{formatTwd(account.bank_balance ?? 0)}</div>
              </div>
              <div className="min-w-0">
                <span className="text-xs text-slate-500">{account.shared_with}的份額（不計入我的資產）</span>
                <div className="font-semibold tabular-nums">{formatTwd(account.shared_balance ?? 0)}</div>
              </div>
            </>
          ) : null}
          <div className="min-w-0">
            <span className="text-xs text-slate-500">金融機構</span>
            <div className="font-semibold">{account.institution ?? "—"}</div>
          </div>
          <div className="min-w-0">
            <span className="text-xs text-slate-500">類別</span>
            <div>{account.account_type}</div>
          </div>
        </div>

        {loading ? (
          <div className="text-xs text-slate-400">載入中...</div>
        ) : (
          <>
            <div>
              <div className="mb-1 text-xs font-bold text-slate-500">最近資金流</div>
              {flows.length === 0 ? (
                <div className="text-xs text-slate-400">無紀錄</div>
              ) : (
                <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto">
                  {flows.map((f) => (
                    <div key={f.id} className="flex justify-between gap-2 py-2 text-sm">
                      <div>
                        <div className="font-semibold">{flowLabels[f.flow_type] ?? f.flow_type}</div>
                        <div className="text-xs text-slate-500">{f.flow_date} {f.title ? `· ${f.title}` : ""}</div>
                      </div>
                      <div className="tabular-nums">{formatTwd(f.amount)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="mb-1 text-xs font-bold text-slate-500">最近交易</div>
              {trades.length === 0 ? (
                <div className="text-xs text-slate-400">無紀錄</div>
              ) : (
                <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto">
                  {trades.map((t) => (
                    <div key={t.id} className="flex justify-between gap-2 py-2 text-sm">
                      <div>
                        <div className="font-semibold">
                          {t.symbol} · {t.side === "buy" ? "買入" : "賣出"}
                        </div>
                        <div className="text-xs text-slate-500">{t.trade_date}</div>
                      </div>
                      <div className={`tabular-nums ${Number(t.cash_impact) >= 0 ? "positive" : "negative"}`}>
                        {formatTwd(t.cash_impact)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        <form onSubmit={saveSettings} className="grid min-w-0 gap-3 border-t pt-4" style={{ borderColor: "var(--line)" }}>
          <div className="text-sm font-extrabold">設定</div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={`btn min-h-11 ${forStock ? "btn-primary" : ""}`} onClick={() => setForStock((v) => !v)}>
              股票
            </button>
            <button type="button" className={`btn min-h-11 ${forLedger ? "btn-primary" : ""}`} onClick={() => setForLedger((v) => !v)}>
              生活記帳
            </button>
          </div>
          {forLedger ? (
            <>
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
              <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
                <input type="checkbox" className="h-5 w-5" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
                預設付款
              </label>
              {payKind === "credit_card" ? (
                <div className="grid grid-cols-2 gap-2">
                  <label className="grid min-w-0 gap-1 text-sm font-bold text-slate-600">
                    結帳日
                    <input
                      value={statementDay}
                      onChange={(e) => setStatementDay(e.target.value.replace(/[^\d]/g, ""))}
                      inputMode="numeric"
                      className="min-h-11 w-full min-w-0 rounded-lg border px-3 text-base"
                    />
                  </label>
                  <label className="grid min-w-0 gap-1 text-sm font-bold text-slate-600">
                    繳費日
                    <input
                      value={dueDay}
                      onChange={(e) => setDueDay(e.target.value.replace(/[^\d]/g, ""))}
                      inputMode="numeric"
                      className="min-h-11 w-full min-w-0 rounded-lg border px-3 text-base"
                    />
                  </label>
                </div>
              ) : null}
            </>
          ) : null}
          {error ? <div className="text-sm font-bold text-red-700">{error}</div> : null}
          {ok ? <div className="text-sm font-bold text-teal-800">已儲存</div> : null}
          <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>
            {busy ? "儲存中..." : "儲存設定"}
          </button>
        </form>
      </div>
    </Modal>
  );
}

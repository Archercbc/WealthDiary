"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import type { LedgerAccount, RecurringRule } from "@/services/ledger";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from "@/lib/ledgerParse";
import { formatTwd } from "@/lib/money";

const field = "min-h-11 w-full rounded-lg border bg-white px-3 text-base";

const PRESETS = [
  { title: "房租", category: "固定支出", day_of_month: 1 },
  { title: "電信費", category: "固定支出", day_of_month: 5 },
  { title: "串流訂閱", category: "娛樂", day_of_month: 1 },
  { title: "保險", category: "固定支出", day_of_month: 10 },
] as const;

type RulePreset = (typeof PRESETS)[number];

function isRule(value: RecurringRule | RulePreset): value is RecurringRule {
  return "id" in value;
}

function taipeiToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** 短月份沒有 31 日時，下次日期落在該月最後一天 */
function nextDue(day: number) {
  const today = taipeiToday();
  const [year, month] = today.split("-").map(Number);

  function at(y: number, monthIndex: number) {
    const last = new Date(Date.UTC(y, monthIndex + 1, 0)).getUTCDate();
    const date = Math.min(day, last);
    return `${y}-${String(monthIndex + 1).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
  }

  const current = at(year, month - 1);
  if (current >= today) return current;
  const next = new Date(Date.UTC(year, month, 1));
  return at(next.getUTCFullYear(), next.getUTCMonth());
}

function shortDate(iso: string) {
  const [, month, day] = iso.split("-");
  return `${Number(month)}/${Number(day)}`;
}

export function RecurringManager({ rules, accounts }: { rules: RecurringRule[]; accounts: LedgerAccount[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<RecurringRule | RulePreset | "new" | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function patch(id: string, body: object) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/ledger/recurring/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "更新失敗");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新失敗");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/ledger/recurring/${id}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "刪除失敗");
      setConfirmId(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "刪除失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold">固定扣款</h1>
        <button type="button" className="btn btn-primary min-h-11 px-4 text-sm" onClick={() => setEditing("new")}>
          新增
        </button>
      </div>
      {error ? <p className="text-sm font-bold text-red-700">{error}</p> : null}

      <section className="panel">
        {rules.length === 0 ? (
          <div className="grid gap-3 p-4">
            <div className="text-sm font-bold text-slate-600">從常見項目開始</div>
            <div className="grid grid-cols-2 gap-2">
              {PRESETS.map((preset) => (
                <button key={preset.title} type="button" className="btn min-h-11 px-3 text-sm" onClick={() => setEditing(preset)}>
                  {preset.title}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {rules.map((rule) => {
              const due = nextDue(rule.day_of_month);
              return (
                <li key={rule.id} className="grid gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className={rule.is_active ? "" : "opacity-60"}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold">{rule.title}</span>
                      {!rule.is_active ? <span className="badge">已停用</span> : null}
                    </div>
                    <div className="mt-1 text-sm text-slate-500">
                      每月 {rule.day_of_month} 日 · 下次 {shortDate(due)} · {rule.category}
                      {rule.account_name ? ` · ${rule.account_name}` : " · 預設帳戶"}
                    </div>
                    <div className="mt-1 text-sm font-extrabold tabular-nums">{formatTwd(rule.amount)}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={`btn min-h-11 px-3 text-sm ${rule.is_active ? "" : "btn-primary"}`}
                      disabled={busy}
                      onClick={() => void patch(rule.id, { is_active: !rule.is_active })}
                    >
                      {rule.is_active ? "停用" : "啟用"}
                    </button>
                    <button type="button" className="btn min-h-11 px-3 text-sm" onClick={() => setEditing(rule)}>
                      編輯
                    </button>
                    {confirmId === rule.id ? (
                      <>
                        <button type="button" className="btn min-h-11 px-3 text-sm text-red-700" disabled={busy} onClick={() => void remove(rule.id)}>
                          確定刪除
                        </button>
                        <button type="button" className="btn min-h-11 px-3 text-sm" onClick={() => setConfirmId(null)}>
                          取消
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn min-h-11 px-3 text-sm text-red-700" onClick={() => setConfirmId(rule.id)}>
                        刪除
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {editing ? (
        <RuleDialog
          key={editing === "new" ? "new" : isRule(editing) ? editing.id : editing.title}
          rule={editing !== "new" && isRule(editing) ? editing : null}
          preset={editing !== "new" && !isRule(editing) ? editing : null}
          accounts={accounts}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function RuleDialog({
  rule,
  preset,
  accounts,
  onClose,
}: {
  rule: RecurringRule | null;
  preset: RulePreset | null;
  accounts: LedgerAccount[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [direction, setDirection] = useState<"expense" | "income">(rule?.direction ?? "expense");
  const [category, setCategory] = useState(rule?.category ?? preset?.category ?? "固定支出");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const categories: readonly string[] = direction === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    const amount = Number(fd.get("amount"));
    const day = Number(fd.get("day_of_month"));
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("金額要大於 0");
      setBusy(false);
      return;
    }
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      setError("扣款日要介於 1 到 31");
      setBusy(false);
      return;
    }
    const body = {
      title: String(fd.get("title") || "").trim(),
      amount,
      direction,
      category,
      account_id: String(fd.get("account_id") || "") || null,
      day_of_month: day,
      note: String(fd.get("note") || "").trim() || null,
      is_active: rule?.is_active ?? true,
    };
    try {
      const res = await fetch(rule ? `/api/ledger/recurring/${rule.id}` : "/api/ledger/recurring", {
        method: rule ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "儲存失敗");
      onClose();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "儲存失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title={rule ? "編輯固定扣款" : "新增固定扣款"} onClose={onClose}>
      <form onSubmit={save} className="grid gap-3">
        <label className="grid gap-1 text-sm font-bold text-slate-600">
          名稱
          <input name="title" required defaultValue={rule?.title ?? preset?.title ?? ""} placeholder="房租" className={field} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 text-sm font-bold text-slate-600">
            金額
            <input
              name="amount"
              type="number"
              inputMode="decimal"
              enterKeyHint="done"
              step="1"
              min="1"
              required
              defaultValue={rule?.amount ?? ""}
              className={field}
            />
          </label>
          <label className="grid gap-1 text-sm font-bold text-slate-600">
            每月幾日
            <input
              name="day_of_month"
              type="number"
              inputMode="numeric"
              min="1"
              max="31"
              step="1"
              required
              defaultValue={rule?.day_of_month ?? preset?.day_of_month ?? 1}
              className={field}
            />
          </label>
        </div>
        <div className="panel-note">若當月沒有這一天（例如 31 日），會記在該月最後一天。</div>

        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["expense", "支出"],
              ["income", "收入"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`min-h-11 rounded-full border text-sm font-bold ${
                direction === value ? "border-teal-700 bg-teal-700 text-white" : "border-slate-200 bg-white"
              }`}
              onClick={() => {
                setDirection(value);
                const next: readonly string[] = value === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
                if (!next.includes(category)) setCategory(value === "income" ? INCOME_CATEGORIES[0] : "固定支出");
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {(categories.includes(category) ? categories : [category, ...categories]).map((item) => (
            <button
              key={item}
              type="button"
              className={`min-h-11 rounded-full border px-3 text-sm font-bold ${
                category === item ? "border-teal-700 bg-teal-700 text-white" : "border-slate-200 bg-white"
              }`}
              onClick={() => setCategory(item)}
            >
              {item}
            </button>
          ))}
        </div>

        <label className="grid gap-1 text-sm font-bold text-slate-600">
          帳戶
          <select name="account_id" defaultValue={rule?.account_id ?? ""} className={field}>
            <option value="">預設付款帳戶</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.pay_kind === "credit_card" ? `${account.name}（家人支付）` : account.name}
              </option>
            ))}
          </select>
        </label>

        <input name="note" defaultValue={rule?.note ?? ""} placeholder="備註" className={field} />
        {error ? <p className="text-sm font-bold text-red-700">{error}</p> : null}
        <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>
          {busy ? "儲存中..." : "儲存"}
        </button>
      </form>
    </Modal>
  );
}

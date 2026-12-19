"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import type { LedgerAccount, LedgerTemplate, PayKind } from "@/services/ledger";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from "@/lib/ledgerParse";
import { formatTwd } from "@/lib/money";

const field = "min-h-11 w-full rounded-lg border bg-white px-3 text-base";

const PAY_KIND_LABEL: Record<PayKind, string> = {
  cash: "現金",
  bank: "銀行",
  e_wallet: "電子錢包",
  credit_card: "信用卡",
};

type Props = {
  budget: number;
  accounts: LedgerAccount[];
  templates: LedgerTemplate[];
};

async function readError(res: Response, fallback: string) {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? fallback);
  return data;
}

function payKindLabel(kind: PayKind | null) {
  if (!kind) return "未設定";
  if (kind === "credit_card") return "信用卡（家人支付）";
  return PAY_KIND_LABEL[kind];
}

export function LedgerSettings({ budget, accounts, templates }: Props) {
  const ledgerAccounts = accounts.filter((account) => account.use_for_ledger);
  return (
    <div className="min-w-0 space-y-5">
      <BudgetForm budget={budget} />
      <PaymentPanel accounts={ledgerAccounts} />
      <TemplateSection templates={templates} accounts={ledgerAccounts} />
    </div>
  );
}

function BudgetForm({ budget }: { budget: number }) {
  return <BudgetFields key={budget} budget={budget} />;
}

function BudgetFields({ budget }: { budget: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(budget));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) {
      setError("預算不能是負數");
      return;
    }
    setBusy(true);
    setError(null);
    setOk(false);
    try {
      const res = await fetch("/api/ledger/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ monthly_budget: amount }),
      });
      await readError(res, "儲存失敗");
      setOk(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "儲存失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">每月預算</h2>
      </div>
      <form onSubmit={save} className="grid gap-3 p-4">
        <label className="grid max-w-xs gap-1 text-sm font-bold text-slate-600">
          金額
          <span className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">$</span>
            <input
              value={value}
              onChange={(e) => {
                setValue(e.target.value.replace(/[^\d]/g, ""));
                setOk(false);
              }}
              inputMode="numeric"
              enterKeyHint="done"
              required
              className={`${field} pl-7`}
            />
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          {[10000, 15000, 20000].map((preset) => (
            <button key={preset} type="button" className="btn min-h-11 px-3 text-sm font-[inherit]" onClick={() => setValue(String(preset))}>
              {preset.toLocaleString("zh-TW")}
            </button>
          ))}
        </div>
        <button type="submit" className="btn btn-primary min-h-11 max-w-xs px-4" disabled={busy}>
          {busy ? "儲存中..." : "儲存預算"}
        </button>
        {ok ? <span className="text-sm font-bold text-teal-800">已儲存</span> : null}
        {error ? <div className="w-full text-sm font-bold text-red-700">{error}</div> : null}
      </form>
    </section>
  );
}

function PaymentPanel({ accounts }: { accounts: LedgerAccount[] }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">付款方式</h2>
          <div className="panel-note">帳戶用途與預設付款在現金帳戶管理</div>
        </div>
        <Link href="/cash" className="btn min-h-11 px-3 text-sm">
          到現金帳戶管理
        </Link>
      </div>
      {accounts.length === 0 ? (
        <div className="p-4 text-sm text-slate-500">還沒有記帳用的付款方式</div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {accounts.map((account) => (
            <li key={account.id} className="flex min-h-11 items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0">
                <span className="font-extrabold">{account.name}</span>
                <span className="mt-1 flex flex-wrap gap-1">
                  <span className="badge">{payKindLabel(account.pay_kind)}</span>
                  {account.is_default_payment ? <span className="badge badge-good">預設</span> : null}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TemplateSection({ templates, accounts }: { templates: LedgerTemplate[]; accounts: LedgerAccount[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<LedgerTemplate | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/ledger/templates/${id}`, { method: "DELETE" });
      await readError(res, "刪除失敗");
      setEditing(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "刪除失敗");
    } finally {
      setBusy(false);
    }
  }

  async function move(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= templates.length) return;
    const ids = templates.map((template) => template.id);
    const [item] = ids.splice(index, 1);
    ids.splice(target, 0, item);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/ledger/templates/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      await readError(res, "排序失敗");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "排序失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="templates" className="panel">
      <div className="panel-head">
        <h2 className="panel-title">常用模板</h2>
        <button type="button" className="btn min-h-11 px-3 text-sm" onClick={() => setEditing("new")}>
          新增模板
        </button>
      </div>
      {error ? <div className="px-4 pt-3 text-sm font-bold text-red-700">{error}</div> : null}
      {templates.length === 0 ? (
        <div className="p-4 text-sm text-slate-500">尚無模板</div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {templates.map((template, index) => {
            const account = accounts.find((item) => item.id === template.account_id);
            return (
              <li key={template.id} className="flex min-w-0 items-center gap-1 px-2 py-1">
                <button type="button" className="min-h-11 min-w-0 flex-1 px-2 py-2 text-left" onClick={() => setEditing(template)}>
                  <div className="font-extrabold">{template.name}</div>
                  <div className="mt-0.5 text-sm text-slate-500">
                    {template.direction === "income" ? "收入" : "支出"} · {template.category} ·{" "}
                    {template.amount != null ? formatTwd(template.amount) : "金額不定"} · {account?.name ?? "預設"}
                  </div>
                </button>
                <button
                  type="button"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-slate-600 disabled:opacity-40"
                  disabled={busy || index === 0}
                  onClick={() => void move(index, -1)}
                  aria-label="上移"
                >
                  <Chevron dir="up" />
                </button>
                <button
                  type="button"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-slate-600 disabled:opacity-40"
                  disabled={busy || index === templates.length - 1}
                  onClick={() => void move(index, 1)}
                  aria-label="下移"
                >
                  <Chevron dir="down" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {editing ? (
        <TemplateDialog
          key={editing === "new" ? "new" : editing.id}
          template={editing === "new" ? null : editing}
          accounts={accounts}
          nextSort={templates.length + 1}
          onClose={() => setEditing(null)}
          onDelete={editing === "new" ? undefined : () => void remove(editing.id)}
          deleteBusy={busy}
        />
      ) : null}
    </section>
  );
}

function Chevron({ dir }: { dir: "up" | "down" }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden fill="none" stroke="currentColor" strokeWidth="2">
      {dir === "up" ? <path d="m6 14 6-6 6 6" /> : <path d="m6 10 6 6 6-6" />}
    </svg>
  );
}

function TemplateDialog({
  template,
  accounts,
  nextSort,
  onClose,
  onDelete,
  deleteBusy,
}: {
  template: LedgerTemplate | null;
  accounts: LedgerAccount[];
  nextSort: number;
  onClose: () => void;
  onDelete?: () => void;
  deleteBusy?: boolean;
}) {
  const router = useRouter();
  const [direction, setDirection] = useState<"expense" | "income">(template?.direction ?? "expense");
  const [category, setCategory] = useState(template?.category ?? EXPENSE_CATEGORIES[0]);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const categories: readonly string[] = direction === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    const rawAmount = String(fd.get("amount") || "").trim();
    const amount = rawAmount === "" ? null : Number(rawAmount);
    if (amount != null && (!Number.isFinite(amount) || amount <= 0)) {
      setError("金額要大於 0，或留空表示每次自填");
      setBusy(false);
      return;
    }
    const body = {
      name: String(fd.get("name") || "").trim(),
      amount,
      direction,
      category,
      account_id: String(fd.get("account_id") || "") || null,
      sort_order: template?.sort_order ?? nextSort,
    };
    try {
      const res = await fetch(template ? `/api/ledger/templates/${template.id}` : "/api/ledger/templates", {
        method: template ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await readError(res, "儲存失敗");
      onClose();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "儲存失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title={template ? "編輯模板" : "新增模板"} onClose={onClose}>
      <form onSubmit={save} className="grid gap-3">
        <label className="grid gap-1 text-sm font-bold text-slate-600">
          名稱
          <input name="name" required defaultValue={template?.name ?? ""} placeholder="午餐" className={field} />
        </label>
        <label className="grid gap-1 text-sm font-bold text-slate-600">
          金額
          <input
            name="amount"
            inputMode="decimal"
            enterKeyHint="done"
            defaultValue={template?.amount ?? ""}
            placeholder="留空則每次自填"
            className={field}
          />
        </label>
        <div className="grid grid-cols-2 gap-1 rounded-lg border p-1" style={{ borderColor: "var(--line)" }}>
          {(
            [
              ["expense", "支出"],
              ["income", "收入"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`btn min-h-11 text-sm ${direction === value ? "btn-primary" : ""}`}
              onClick={() => {
                setDirection(value);
                const next: readonly string[] = value === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
                if (!next.includes(category)) setCategory(next[0]);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              className={`btn min-h-11 px-3 text-sm ${category === item ? "btn-primary" : ""}`}
              onClick={() => setCategory(item)}
            >
              {item}
            </button>
          ))}
        </div>
        <label className="grid gap-1 text-sm font-bold text-slate-600">
          帳戶
          <select name="account_id" defaultValue={template?.account_id ?? ""} className={field}>
            <option value="">預設</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </label>
        {error ? <div className="text-sm font-bold text-red-700">{error}</div> : null}
        <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>
          {busy ? "儲存中..." : "儲存"}
        </button>
        {onDelete ? (
          confirmDelete ? (
            <div className="flex gap-2">
              <button type="button" className="btn min-h-11 flex-1 border-red-200 text-red-700" disabled={deleteBusy} onClick={onDelete}>
                確定刪除
              </button>
              <button type="button" className="btn min-h-11 flex-1" onClick={() => setConfirmDelete(false)}>
                取消
              </button>
            </div>
          ) : (
            <button type="button" className="btn min-h-11 text-red-700" onClick={() => setConfirmDelete(true)}>
              刪除
            </button>
          )
        ) : null}
      </form>
    </Modal>
  );
}

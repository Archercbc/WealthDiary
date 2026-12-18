"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import type { LedgerAccount, LedgerTemplate, PayKind } from "@/services/ledger";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from "@/lib/ledgerParse";
import { formatTwd } from "@/lib/money";

const field = "min-h-11 w-full rounded-lg border bg-white px-3 text-base";

const PAY_KINDS: { value: PayKind; label: string }[] = [
  { value: "cash", label: "現金" },
  { value: "bank", label: "銀行" },
  { value: "e_wallet", label: "電子錢包" },
  { value: "credit_card", label: "信用卡（家人支付）" },
];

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

export function LedgerSettings({ budget, accounts, templates }: Props) {
  return (
    <div className="min-w-0 space-y-5">
      <h1 className="text-2xl font-extrabold">記帳設定</h1>
      <BudgetForm budget={budget} />
      <AccountSection accounts={accounts} />
      <TemplateSection templates={templates} accounts={accounts} />
    </div>
  );
}

function BudgetForm({ budget }: { budget: number }) {
  // key 跟預算走，存檔後輸入框跟伺服器數字，不必在 render 裡 setState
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
        {error ? <p className="w-full text-sm font-bold text-red-700">{error}</p> : null}
      </form>
    </section>
  );
}

function SwitchRow({
  label,
  on,
  onToggle,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 text-sm font-bold" onClick={onToggle}>
      {label}
      <span className={`relative h-7 w-12 shrink-0 rounded-full ${on ? "bg-teal-700" : "bg-slate-300"}`} aria-hidden>
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white ${on ? "left-5" : "left-0.5"}`} />
      </span>
    </button>
  );
}

function PayKindPicker({ value, onChange }: { value: PayKind; onChange: (kind: PayKind) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {PAY_KINDS.map((item) => (
        <button
          key={item.value}
          type="button"
          className={`min-h-11 rounded-lg border px-2 text-sm font-bold ${
            value === item.value ? "border-teal-700 bg-teal-700 text-white" : "border-slate-200 bg-white"
          }`}
          onClick={() => onChange(item.value)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function payKindLabel(kind: PayKind | null) {
  return PAY_KINDS.find((item) => item.value === kind)?.label ?? "未設定";
}

function AccountSection({ accounts }: { accounts: LedgerAccount[] }) {
  const router = useRouter();
  const ledgerAccounts = accounts.filter((account) => account.use_for_ledger);
  const stockAccounts = accounts.filter((account) => !account.use_for_ledger);
  const [stockOpen, setStockOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<LedgerAccount | null>(null);
  const [joining, setJoining] = useState<LedgerAccount | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function patch(id: string, body: object) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/ledger/accounts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await readError(res, "更新失敗");
      setEditing(null);
      setJoining(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">記帳付款方式</h2>
        <button type="button" className="btn min-h-11 px-3 text-sm" onClick={() => setCreating(true)}>
          新增
        </button>
      </div>
      {error ? <p className="px-4 pt-3 text-sm font-bold text-red-700">{error}</p> : null}
      {ledgerAccounts.length === 0 ? (
        <div className="p-4 text-sm text-slate-500">還沒有記帳用的付款方式</div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {ledgerAccounts.map((account) => (
            <li key={account.id}>
              <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 text-left" onClick={() => setEditing(account)}>
                <span>
                  <span className="font-extrabold">{account.name}</span>
                  <span className="mt-0.5 block text-sm text-slate-500">{payKindLabel(account.pay_kind)}</span>
                </span>
                {account.is_default_payment ? <span className="badge">預設</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}

      {stockAccounts.length > 0 ? (
        <div className="border-t border-slate-200">
          <button type="button" className="flex min-h-11 w-full items-center justify-between px-4 text-sm font-bold" onClick={() => setStockOpen((value) => !value)}>
            從股票帳戶加入
            <span className="text-slate-400">{stockOpen ? "收合" : stockAccounts.length}</span>
          </button>
          {stockOpen ? (
            <ul className="divide-y divide-slate-100">
              {stockAccounts.map((account) => (
                <li key={account.id} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2">
                  <span className="font-bold">{account.name}</span>
                  <button type="button" className="btn min-h-11 px-3 text-sm" onClick={() => setJoining(account)}>
                    加入記帳
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {creating ? <AccountCreateModal busy={busy} onClose={() => setCreating(false)} onError={setError} onDone={() => { setCreating(false); router.refresh(); }} /> : null}
      {editing ? (
        <AccountEditModal
          account={editing}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(body) => void patch(editing.id, body)}
        />
      ) : null}
      {joining ? (
        <JoinModal
          account={joining}
          busy={busy}
          onClose={() => setJoining(null)}
          onSave={(payKind) => void patch(joining.id, { use_for_ledger: true, pay_kind: payKind })}
        />
      ) : null}
    </section>
  );
}

function AccountEditModal({
  account,
  busy,
  onClose,
  onSave,
}: {
  account: LedgerAccount;
  busy: boolean;
  onClose: () => void;
  onSave: (body: object) => void;
}) {
  const [payKind, setPayKind] = useState<PayKind>(account.pay_kind ?? "bank");
  const [isDefault, setIsDefault] = useState(account.is_default_payment);
  const [forLedger, setForLedger] = useState(account.use_for_ledger);
  const [forStock, setForStock] = useState(account.use_for_stock);
  const [statementDay, setStatementDay] = useState(account.statement_day == null ? "" : String(account.statement_day));
  const [dueDay, setDueDay] = useState(account.due_day == null ? "" : String(account.due_day));

  return (
    <Modal open title={account.name} onClose={onClose}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            pay_kind: payKind,
            is_default_payment: isDefault,
            use_for_ledger: forLedger,
            use_for_stock: forStock,
            statement_day: payKind === "credit_card" && statementDay ? Number(statementDay) : null,
            due_day: payKind === "credit_card" && dueDay ? Number(dueDay) : null,
          });
        }}
      >
        <PayKindPicker value={payKind} onChange={setPayKind} />
        <SwitchRow label="預設付款" on={isDefault} onToggle={() => setIsDefault((value) => !value)} />
        <SwitchRow label="用於記帳" on={forLedger} onToggle={() => setForLedger((value) => !value)} />
        <SwitchRow label="用於股票" on={forStock} onToggle={() => setForStock((value) => !value)} />
        {payKind === "credit_card" ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-sm font-bold text-slate-600">
              結帳日
              <input value={statementDay} onChange={(e) => setStatementDay(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" className={field} />
            </label>
            <label className="grid gap-1 text-sm font-bold text-slate-600">
              繳款日
              <input value={dueDay} onChange={(e) => setDueDay(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" className={field} />
            </label>
          </div>
        ) : null}
        <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>
          {busy ? "儲存中..." : "儲存"}
        </button>
      </form>
    </Modal>
  );
}

function JoinModal({
  account,
  busy,
  onClose,
  onSave,
}: {
  account: LedgerAccount;
  busy: boolean;
  onClose: () => void;
  onSave: (kind: PayKind) => void;
}) {
  const [payKind, setPayKind] = useState<PayKind>("bank");
  return (
    <Modal open title={`加入 ${account.name}`} onClose={onClose}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(payKind);
        }}
      >
        <PayKindPicker value={payKind} onChange={setPayKind} />
        <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>
          {busy ? "加入中..." : "加入記帳"}
        </button>
      </form>
    </Modal>
  );
}

function AccountCreateModal({
  busy,
  onClose,
  onError,
  onDone,
}: {
  busy: boolean;
  onClose: () => void;
  onError: (message: string) => void;
  onDone: () => void;
}) {
  const [payKind, setPayKind] = useState<PayKind>("cash");
  const [isDefault, setIsDefault] = useState(true);
  const [forStock, setForStock] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLocalBusy(true);
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/ledger/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: String(fd.get("name") || "").trim(),
          pay_kind: payKind,
          is_default_payment: isDefault,
          use_for_ledger: true,
          use_for_stock: forStock,
          statement_day: payKind === "credit_card" && fd.get("statement_day") ? Number(fd.get("statement_day")) : undefined,
          due_day: payKind === "credit_card" && fd.get("due_day") ? Number(fd.get("due_day")) : undefined,
          initial_cash: fd.get("initial_cash") ? Number(fd.get("initial_cash")) : undefined,
        }),
      });
      await readError(res, "新增失敗");
      onDone();
    } catch (err) {
      onError(err instanceof Error ? err.message : "新增失敗");
    } finally {
      setLocalBusy(false);
    }
  }

  const pending = busy || localBusy;
  return (
    <Modal open title="新增付款方式" onClose={onClose}>
      <form onSubmit={create} className="grid gap-3">
        <label className="grid gap-1 text-sm font-bold text-slate-600">
          名稱
          <input name="name" required placeholder="錢包" className={field} />
        </label>
        <PayKindPicker value={payKind} onChange={setPayKind} />
        {payKind === "credit_card" ? (
          <div className="grid grid-cols-2 gap-2">
            <input name="statement_day" inputMode="numeric" placeholder="結帳日" className={field} />
            <input name="due_day" inputMode="numeric" placeholder="繳款日" className={field} />
          </div>
        ) : null}
        <input name="initial_cash" inputMode="numeric" placeholder="初始現金" className={field} />
        <SwitchRow label="設為預設付款" on={isDefault} onToggle={() => setIsDefault((value) => !value)} />
        <SwitchRow label="也用於股票" on={forStock} onToggle={() => setForStock((value) => !value)} />
        <button type="submit" className="btn btn-primary min-h-11" disabled={pending}>
          {pending ? "儲存中..." : "建立"}
        </button>
      </form>
    </Modal>
  );
}

function TemplateSection({ templates, accounts }: { templates: LedgerTemplate[]; accounts: LedgerAccount[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<LedgerTemplate | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ledgerAccounts = accounts.filter((account) => account.use_for_ledger);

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
      {error ? <p className="px-4 pt-3 text-sm font-bold text-red-700">{error}</p> : null}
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
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-slate-600 disabled:opacity-40"
                  disabled={busy || index === 0}
                  onClick={() => void move(index, -1)}
                  aria-label="上移"
                >
                  <Chevron dir="up" />
                </button>
                <button
                  type="button"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-slate-600 disabled:opacity-40"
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
          accounts={ledgerAccounts}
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
          <select name="account_id" defaultValue={template?.account_id ?? ""} className={field}>
            <option value="">預設</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </label>
        {error ? <p className="text-sm font-bold text-red-700">{error}</p> : null}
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

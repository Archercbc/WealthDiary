"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import type { LedgerAccount, LedgerDirection, LedgerTransaction } from "@/services/ledger";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from "@/lib/ledgerParse";
import { formatTwd } from "@/lib/money";

const field = "min-h-11 w-full rounded-lg border bg-white px-3 text-base";

const DOT: Record<string, string> = {
  餐飲: "#0f766e",
  交通: "#0369a1",
  日常: "#b7791f",
  娛樂: "#7c3aed",
  固定支出: "#b42318",
  其他: "#64748b",
  薪資: "#0f766e",
  獎金: "#0f766e",
  其他收入: "#0369a1",
};

type Props = {
  transactions: LedgerTransaction[];
  accounts: LedgerAccount[];
  /** recent：日期分組；history：手機卡片 + 桌面表格，可多選對帳 */
  variant?: "recent" | "history";
  heading?: string;
  actionHref?: string;
  actionLabel?: string;
};

function taipeiToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(iso: string, delta: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + delta));
  return utc.toISOString().slice(0, 10);
}

function dateHeading(iso: string, today: string) {
  const day = iso.slice(0, 10);
  const [, month, date] = day.split("-");
  const weekday = new Intl.DateTimeFormat("zh-TW", {
    weekday: "short",
    timeZone: "Asia/Taipei",
  }).format(new Date(`${day}T12:00:00+08:00`));
  const md = `${Number(month)}/${Number(date)}（${weekday}）`;
  if (day === today) return `今天 ${md}`;
  if (day === addDays(today, -1)) return `昨天 ${md}`;
  return md;
}

function editAccountOptions(accounts: LedgerAccount[], currentIds: Array<string | null>) {
  const keep = new Set(currentIds.filter((id): id is string => !!id));
  // 只列已啟用記帳的帳戶；目前這筆若用了未啟用的帳戶，仍留在清單裡方便改掉
  return accounts.filter((account) => account.use_for_ledger || keep.has(account.id));
}

function accountOptionLabel(account: LedgerAccount) {
  const base = account.pay_kind === "credit_card" ? `${account.name}（家人支付）` : account.name;
  return account.use_for_ledger ? base : `${base}（未啟用記帳）`;
}

function splitTags(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((tag) => tag.replace(/^#/, "").trim())
    .filter(Boolean);
}

function amountClass(tx: LedgerTransaction) {
  if (tx.direction === "income") return "text-teal-700";
  if (tx.direction === "transfer") return "text-slate-500";
  return "text-slate-900";
}

function amountText(tx: LedgerTransaction) {
  const money = formatTwd(tx.amount);
  if (tx.direction === "income") return `+${money}`;
  if (tx.direction === "transfer") return money;
  return `−${money}`;
}

function groupByDate(rows: LedgerTransaction[]) {
  const groups: { date: string; rows: LedgerTransaction[] }[] = [];
  for (const tx of rows) {
    const date = tx.transaction_date.slice(0, 10);
    const last = groups[groups.length - 1];
    if (last && last.date === date) last.rows.push(tx);
    else groups.push({ date, rows: [tx] });
  }
  return groups;
}

function withMissingAccounts(accounts: LedgerAccount[], transactions: LedgerTransaction[]): LedgerAccount[] {
  const map = new Map(accounts.map((account) => [account.id, account]));
  for (const tx of transactions) {
    if (tx.account_id && !map.has(tx.account_id)) {
      map.set(tx.account_id, {
        id: tx.account_id,
        name: tx.account_name ?? "帳戶",
        pay_kind: tx.account_pay_kind,
        is_default_payment: false,
        statement_day: null,
        due_day: null,
        use_for_stock: false,
        use_for_ledger: true,
        shared_with: null,
      });
    }
    if (tx.to_account_id && !map.has(tx.to_account_id)) {
      map.set(tx.to_account_id, {
        id: tx.to_account_id,
        name: tx.to_account_name ?? "帳戶",
        pay_kind: null,
        is_default_payment: false,
        statement_day: null,
        due_day: null,
        use_for_stock: false,
        use_for_ledger: true,
        shared_with: null,
      });
    }
  }
  return [...map.values()];
}

function CheckIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
      <circle cx="12" cy="12" r="9" fill={on ? "var(--teal)" : "none"} stroke={on ? "var(--teal)" : "#94a3b8"} strokeWidth="2" />
      {on ? <path d="M8 12.5 11 15.5 16.5 9" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /> : null}
    </svg>
  );
}

function RowBody({ tx }: { tx: LedgerTransaction }) {
  const title = tx.title || tx.category;
  const meta = [tx.memo, tx.tags.length ? tx.tags.map((tag) => `#${tag}`).join(" ") : null].filter(Boolean).join(" · ");
  const account =
    tx.direction === "transfer"
      ? `${tx.account_name ?? "帳戶"} → ${tx.to_account_name ?? "帳戶"}`
      : (tx.account_name ?? "");
  const card = tx.direction === "expense" && tx.account_pay_kind === "credit_card";

  return (
    <>
      <i className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DOT[tx.category] ?? "#64748b" }} />
      <span className="min-w-0 flex-1 text-left">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-bold text-slate-900">{title}</span>
          {card ? <span className="badge">家人支付</span> : null}
          {tx.direction === "transfer" ? <span className="badge">轉帳</span> : null}
          {tx.direction === "income" ? <span className="badge">收入</span> : null}
        </span>
        {meta ? <span className="mt-0.5 block truncate text-xs text-slate-500">{meta}</span> : null}
        {account ? <span className="mt-0.5 block truncate text-xs text-slate-400">{account}</span> : null}
      </span>
      <span className={`shrink-0 text-sm font-extrabold tabular-nums ${amountClass(tx)}`}>{amountText(tx)}</span>
    </>
  );
}

export function RecentList({
  transactions,
  accounts,
  variant = "recent",
  heading,
  actionHref,
  actionLabel,
}: Props) {
  const router = useRouter();
  const today = taipeiToday();
  const selectable = variant === "history";
  const options = withMissingAccounts(accounts, transactions);
  const sig = transactions.map((tx) => tx.id).join(",");
  const [selection, setSelection] = useState<{ sig: string; ids: string[] }>({ sig, ids: [] });
  const selected = selection.sig === sig ? selection.ids : [];
  const [editing, setEditing] = useState<LedgerTransaction | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function setSelected(ids: string[]) {
    setSelection({ sig, ids });
  }

  async function toggleReconciled(tx: LedgerTransaction) {
    setPendingId(tx.id);
    setError(null);
    try {
      const res = await fetch(`/api/ledger/transactions/${tx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_reconciled: !tx.is_reconciled }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "更新失敗");
      router.refresh();
      window.dispatchEvent(new Event("ledger:changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新失敗");
    } finally {
      setPendingId(null);
    }
  }

  async function markSelected() {
    if (selected.length === 0) return;
    setBulkBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/ledger/transactions/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selected, is_reconciled: true }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "對帳失敗");
      setSelected([]);
      router.refresh();
      window.dispatchEvent(new Event("ledger:changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "對帳失敗");
    } finally {
      setBulkBusy(false);
    }
  }

  // 明細可能沒照日期回來，分組前先排好，避免同一天被拆開
  const ordered = [...transactions].sort((a, b) => {
    if (a.transaction_date !== b.transaction_date) return a.transaction_date < b.transaction_date ? 1 : -1;
    return a.created_at < b.created_at ? 1 : -1;
  });
  const groups = groupByDate(ordered);
  const allChecked = ordered.length > 0 && selected.length === ordered.length;

  return (
    <section className="panel">
      {heading ? (
        <div className="panel-head">
          <h2 className="panel-title">{heading}</h2>
          {actionHref && actionLabel ? (
            <Link href={actionHref} className="text-sm font-bold text-teal-800">
              {actionLabel}
            </Link>
          ) : null}
        </div>
      ) : null}

      {error ? <div className="px-4 pt-3 text-sm font-bold text-red-700">{error}</div> : null}

      {transactions.length === 0 ? (
        <div className="p-4 text-sm text-slate-500">{selectable ? "沒有符合的紀錄" : "尚無紀錄"}</div>
      ) : (
        <>
          <div className={selectable ? "lg:hidden" : undefined}>
            {groups.map((group) => (
              <div key={group.date}>
                <div className="bg-slate-50 px-4 py-2 text-xs font-bold text-slate-500">{dateHeading(group.date, today)}</div>
                <ul className="divide-y divide-slate-100">
                  {group.rows.map((tx) => (
                    <li key={tx.id} className="flex items-stretch">
                      <button
                        type="button"
                        className="flex min-h-11 flex-1 items-start gap-2 px-3 py-3"
                        onClick={() => setEditing(tx)}
                      >
                        <RowBody tx={tx} />
                      </button>
                      <button
                        type="button"
                        className="grid w-11 shrink-0 place-items-center"
                        aria-label={tx.is_reconciled ? "取消對帳" : "標記已對帳"}
                        disabled={pendingId === tx.id}
                        onClick={() => void toggleReconciled(tx)}
                      >
                        <CheckIcon on={tx.is_reconciled} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {selectable ? (
            <div className="hidden lg:block">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-xs text-slate-500" style={{ borderColor: "var(--line)" }}>
                  <tr>
                    <th className="w-12 px-1 py-1">
                      <label className="grid h-11 w-11 place-items-center">
                        <input
                          type="checkbox"
                          className="h-5 w-5"
                          checked={allChecked}
                          aria-label="選取全部"
                          onChange={() => setSelected(allChecked ? [] : ordered.map((tx) => tx.id))}
                        />
                      </label>
                    </th>
                    <th className="px-2 py-3 font-bold">日期</th>
                    <th className="px-2 py-3 font-bold">項目</th>
                    <th className="px-2 py-3 font-bold">帳戶</th>
                    <th className="px-2 py-3 text-right font-bold">金額</th>
                    <th className="w-14 px-2 py-3 font-bold">對帳</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ordered.map((tx) => (
                    <tr key={tx.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setEditing(tx)}>
                      <td className="px-1 py-1" onClick={(e) => e.stopPropagation()}>
                        <label className="grid h-11 w-11 place-items-center">
                          <input
                            type="checkbox"
                            className="h-5 w-5"
                            checked={selected.includes(tx.id)}
                            aria-label={`選取${tx.title || tx.category}`}
                            onChange={() => {
                              setSelected(
                                selected.includes(tx.id) ? selected.filter((id) => id !== tx.id) : [...selected, tx.id],
                              );
                            }}
                          />
                        </label>
                      </td>
                      <td className="whitespace-nowrap px-2 py-3 text-slate-500">{tx.transaction_date.slice(5, 10)}</td>
                      <td className="px-2 py-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-bold">
                          <i className="h-2.5 w-2.5 rounded-full" style={{ background: DOT[tx.category] ?? "#64748b" }} />
                          {tx.title || tx.category}
                          <span className="font-normal text-slate-400">{tx.category}</span>
                          {tx.direction === "expense" && tx.account_pay_kind === "credit_card" ? (
                            <span className="badge">家人支付</span>
                          ) : null}
                        </div>
                        {tx.memo || tx.tags.length ? (
                          <div className="mt-0.5 truncate text-xs text-slate-500">
                            {[tx.memo, tx.tags.map((tag) => `#${tag}`).join(" ")].filter(Boolean).join(" · ")}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-2 py-3 text-slate-500">
                        {tx.direction === "transfer"
                          ? `${tx.account_name ?? "—"} → ${tx.to_account_name ?? "—"}`
                          : (tx.account_name ?? "—")}
                      </td>
                      <td className={`px-2 py-3 text-right font-extrabold tabular-nums ${amountClass(tx)}`}>{amountText(tx)}</td>
                      <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="grid h-11 w-11 place-items-center"
                          aria-label={tx.is_reconciled ? "取消對帳" : "標記已對帳"}
                          disabled={pendingId === tx.id}
                          onClick={() => void toggleReconciled(tx)}
                        >
                          <CheckIcon on={tx.is_reconciled} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}

      {selectable && selected.length > 0 ? (
        <div
          className="fixed inset-x-4 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-40 flex items-center justify-between gap-3 rounded-lg border bg-white px-4 py-3 shadow-xl lg:bottom-6 lg:left-[calc(248px+2rem)] lg:right-8"
          style={{ borderColor: "var(--line)" }}
        >
          <div className="text-sm font-bold">已選 {selected.length} 筆</div>
          <button type="button" className="btn btn-primary min-h-11 px-4 text-sm" disabled={bulkBusy} onClick={() => void markSelected()}>
            {bulkBusy ? "更新中..." : "標記已對帳"}
          </button>
        </div>
      ) : null}

      {editing ? (
        <EditDialog
          key={editing.id}
          tx={editing}
          accounts={options}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

function EditDialog({
  tx,
  accounts,
  onClose,
}: {
  tx: LedgerTransaction;
  accounts: LedgerAccount[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [direction, setDirection] = useState<LedgerDirection>(tx.direction);
  const [category, setCategory] = useState(tx.category);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tagText, setTagText] = useState(tx.tags.join(" "));
  const categories: readonly string[] = direction === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const categoryList = categories.includes(category) ? [...categories] : [category, ...categories];
  const accountChoices = editAccountOptions(accounts, [tx.account_id, tx.to_account_id]);
  const defaultAccountId = tx.account_id ?? accountChoices.find((account) => account.use_for_ledger)?.id ?? "";
  const tagChips = splitTags(tagText);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    const amount = Number(fd.get("amount"));
    const toAccount = String(fd.get("to_account_id") || "");
    const accountId = String(fd.get("account_id") || "");
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("金額要大於 0");
      setBusy(false);
      return;
    }
    if (!accountId) {
      setError("請選擇付款帳戶");
      setBusy(false);
      return;
    }
    if (direction === "transfer" && !toAccount) {
      setError("轉帳要選轉入帳戶");
      setBusy(false);
      return;
    }
    if (direction === "transfer" && toAccount === accountId) {
      setError("轉出與轉入不能是同一個帳戶");
      setBusy(false);
      return;
    }
    try {
      const res = await fetch(`/api/ledger/transactions/${tx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: String(fd.get("title") || "") || null,
          amount,
          direction,
          transaction_date: fd.get("transaction_date"),
          category,
          account_id: accountId,
          to_account_id: direction === "transfer" ? toAccount : null,
          memo: String(fd.get("memo") || "") || null,
          tags: splitTags(tagText),
          is_reconciled: fd.get("is_reconciled") === "on",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "儲存失敗");
      onClose();
      router.refresh();
      window.dispatchEvent(new Event("ledger:changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "儲存失敗");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/ledger/transactions/${tx.id}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "刪除失敗");
      onClose();
      router.refresh();
      window.dispatchEvent(new Event("ledger:changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "刪除失敗");
      setBusy(false);
    }
  }

  return (
    <Modal open title="編輯紀錄" onClose={onClose}>
      <form onSubmit={save} className="grid min-w-0 gap-3">
        <label className="grid min-w-0 gap-1 text-sm font-bold text-slate-600">
          項目
          <input name="title" defaultValue={tx.title ?? ""} className={`${field} min-w-0`} />
        </label>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
          <label className="grid min-w-0 gap-1 text-sm font-bold text-slate-600">
            金額
            <input
              name="amount"
              inputMode="decimal"
              enterKeyHint="done"
              required
              defaultValue={tx.amount}
              className={`${field} min-w-0`}
            />
          </label>
          <label className="grid min-w-0 gap-1 text-sm font-bold text-slate-600">
            日期
            <input
              name="transaction_date"
              type="date"
              required
              defaultValue={tx.transaction_date.slice(0, 10)}
              className={`${field} min-w-0 max-w-full`}
            />
          </label>
        </div>

        <div className="grid grid-cols-3 gap-1 rounded-lg border p-1" style={{ borderColor: "var(--line)" }}>
          {(
            [
              ["expense", "支出"],
              ["income", "收入"],
              ["transfer", "轉帳"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`btn min-h-11 text-sm ${direction === value ? "btn-primary" : ""}`}
              onClick={() => {
                setDirection(value);
                if (value === "income" && !(INCOME_CATEGORIES as readonly string[]).includes(category)) {
                  setCategory(INCOME_CATEGORIES[0]);
                }
                if (value !== "income" && !(EXPENSE_CATEGORIES as readonly string[]).includes(category)) {
                  setCategory("其他");
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {categoryList.map((item) => (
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

        <label className="grid min-w-0 gap-1 text-sm font-bold text-slate-600">
          {direction === "transfer" ? "轉出帳戶" : "帳戶"}
          <select name="account_id" required defaultValue={defaultAccountId} className={`${field} min-w-0`}>
            {accountChoices.map((account) => (
              <option key={account.id} value={account.id}>
                {accountOptionLabel(account)}
              </option>
            ))}
          </select>
        </label>

        {direction === "transfer" ? (
          <label className="grid min-w-0 gap-1 text-sm font-bold text-slate-600">
            轉入帳戶
            <select name="to_account_id" defaultValue={tx.to_account_id ?? ""} className={`${field} min-w-0`}>
              <option value="">選擇帳戶</option>
              {accountChoices.map((account) => (
                <option key={account.id} value={account.id}>
                  {accountOptionLabel(account)}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="grid min-w-0 gap-1 text-sm font-bold text-slate-600">
          備註
          <input name="memo" defaultValue={tx.memo ?? ""} className={`${field} min-w-0`} />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-bold text-slate-600">
          標籤
          <input
            name="tags"
            value={tagText}
            onChange={(e) => setTagText(e.target.value)}
            placeholder="#代墊 #午餐"
            className={`${field} min-w-0`}
          />
        </label>
        {tagChips.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {tagChips.map((tag) => (
              <span key={tag} className="badge">
                #{tag}
              </span>
            ))}
          </div>
        ) : null}

        <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
          <input name="is_reconciled" type="checkbox" defaultChecked={tx.is_reconciled} className="h-5 w-5" />
          已對帳
        </label>

        {error ? <div className="text-sm font-bold text-red-700">{error}</div> : null}

        <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>
          {busy ? "儲存中..." : "儲存"}
        </button>

        {confirmDelete ? (
          <div className="flex gap-2">
            <button type="button" className="btn min-h-11 flex-1 border-red-200 text-red-700" disabled={busy} onClick={() => void remove()}>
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
        )}
      </form>
    </Modal>
  );
}

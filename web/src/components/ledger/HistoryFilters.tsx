"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from "@/lib/ledgerParse";

const field = "min-h-11 w-full rounded-lg border bg-white px-3 text-base";

type AccountOption = { id: string; name: string };

type Props = {
  month: string;
  accountId: string;
  category: string;
  tag: string;
  q: string;
  unreconciled: boolean;
  accounts: AccountOption[];
  months: string[];
};

function monthLabel(month: string) {
  if (month === "all") return "全部月份";
  const [year, m] = month.split("-");
  return `${year}年${Number(m)}月`;
}

function shiftMonth(month: string, delta: number, fallback: string) {
  const base = month === "all" ? fallback : month;
  const [year, m] = base.split("-").map(Number);
  const dt = new Date(Date.UTC(year, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** 手機第一屏只留月份、搜尋和篩選；條件仍寫在網址上。 */
export function HistoryFilters(props: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(props.q);
  const current = props.months[0] ?? props.month;

  function push(next: Partial<Props>) {
    const month = next.month ?? props.month;
    const accountId = next.accountId ?? props.accountId;
    const category = next.category ?? props.category;
    const tag = (next.tag ?? props.tag).trim();
    const query = (next.q ?? props.q).trim();
    const unreconciled = next.unreconciled ?? props.unreconciled;
    const params = new URLSearchParams();
    if (month && month !== current) params.set("month", month);
    if (month === "all") params.set("month", "all");
    if (accountId) params.set("account_id", accountId);
    if (category) params.set("category", category);
    if (tag) params.set("tag", tag);
    if (query) params.set("q", query);
    if (unreconciled) params.set("reconciled", "false");
    const qs = params.toString();
    router.push(qs ? `/ledger/history?${qs}` : "/ledger/history", { scroll: false });
  }

  const accountName = props.accounts.find((account) => account.id === props.accountId)?.name;
  const chips = [
    props.accountId && accountName ? { key: "account", label: accountName, clear: () => push({ accountId: "" }) } : null,
    props.category ? { key: "category", label: props.category, clear: () => push({ category: "" }) } : null,
    props.tag ? { key: "tag", label: `#${props.tag}`, clear: () => push({ tag: "" }) } : null,
    props.q ? { key: "q", label: props.q, clear: () => push({ q: "" }) } : null,
    props.unreconciled ? { key: "open", label: "未對帳", clear: () => push({ unreconciled: false }) } : null,
  ].filter((chip): chip is { key: string; label: string; clear: () => void } => chip != null);

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <button type="button" className="btn min-h-11 w-11 px-0 text-lg" aria-label="上個月" onClick={() => push({ month: shiftMonth(props.month, -1, current) })}>
          ‹
        </button>
        <div className="min-w-0 flex-1 text-center text-base font-extrabold">{monthLabel(props.month === "all" ? "all" : props.month)}</div>
        <button type="button" className="btn min-h-11 w-11 px-0 text-lg" aria-label="下個月" onClick={() => push({ month: shiftMonth(props.month, 1, current) })}>
          ›
        </button>
      </div>
      <div className="flex gap-2">
        <form
          className="min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            push({ q });
          }}
        >
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜尋品項或備註"
            enterKeyHint="search"
            aria-label="搜尋"
            className={field}
          />
        </form>
        <button type="button" className="btn min-h-11 px-3" onClick={() => setOpen(true)}>
          篩選
        </button>
      </div>
      {props.month !== "all" ? (
        <button type="button" className="min-h-11 justify-self-start text-sm font-bold text-teal-800" onClick={() => push({ month: "all" })}>
          全部月份
        </button>
      ) : null}
      {chips.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {chips.map((chip) => (
            <button key={chip.key} type="button" className="badge min-h-11 px-3" onClick={chip.clear}>
              {chip.label} ×
            </button>
          ))}
        </div>
      ) : null}
      {open ? (
        <FilterSheet
          {...props}
          onClose={() => setOpen(false)}
          onApply={(next) => {
            push(next);
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function FilterSheet({
  accountId,
  category,
  tag,
  unreconciled,
  accounts,
  onClose,
  onApply,
}: Props & { onClose: () => void; onApply: (next: Partial<Props>) => void }) {
  const [account, setAccount] = useState(accountId);
  const [cat, setCat] = useState(category);
  const [tagText, setTagText] = useState(tag);
  const [openOnly, setOpenOnly] = useState(unreconciled);

  return (
    <Modal open title="篩選" onClose={onClose}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onApply({ accountId: account, category: cat, tag: tagText, unreconciled: openOnly });
        }}
      >
        <label className="grid gap-1 text-sm font-bold text-slate-600">
          帳戶
          <select value={account} onChange={(e) => setAccount(e.target.value)} className={field}>
            <option value="">全部帳戶</option>
            {accounts.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-bold text-slate-600">
          分類
          <select value={cat} onChange={(e) => setCat(e.target.value)} className={field}>
            <option value="">全部分類</option>
            {[...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES].map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-bold text-slate-600">
          標籤
          <input value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="代墊" className={field} />
        </label>
        <button type="button" className="flex min-h-11 items-center justify-between text-sm font-bold" onClick={() => setOpenOnly((value) => !value)}>
          只看未對帳
          <span className={`relative h-7 w-12 rounded-full ${openOnly ? "bg-teal-700" : "bg-slate-300"}`} aria-hidden>
            <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white ${openOnly ? "left-5" : "left-0.5"}`} />
          </span>
        </button>
        <button type="submit" className="btn btn-primary min-h-11">
          套用
        </button>
      </form>
    </Modal>
  );
}

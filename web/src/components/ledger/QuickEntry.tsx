"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { LedgerAccount, LedgerDirection, LedgerTemplate, PayKind } from "@/services/ledger";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, parseQuickInput } from "@/lib/ledgerParse";
import { formatTwd } from "@/lib/money";
import { useLedgerToast } from "@/components/ledger/LedgerToast";

const field = "min-h-11 w-full rounded-lg border bg-white px-3 text-base";

type Props = {
  accounts: LedgerAccount[];
  templates: LedgerTemplate[];
  defaultAccountId: string | null;
  today: string;
  /** 放在 modal 裡時不要再包一層 panel */
  embedded?: boolean;
  onSaved?: () => void;
  /** modal 開啟且資料就緒後，把焦點放到輸入框 */
  autoFocus?: boolean;
};

function chipClass(active: boolean) {
  return `inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-bold ${
    active ? "border-teal-700 bg-teal-700 text-white" : "bg-white text-slate-700"
  }`;
}

function segClass(active: boolean) {
  return `btn min-h-11 px-3 text-sm ${active ? "btn-primary" : ""}`;
}

function payLabel(kind: PayKind | null, name: string) {
  if (kind === "credit_card") return `${name} · 家人支付`;
  return name;
}

function PayIcon({ kind }: { kind: PayKind | null }) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "h-4 w-4",
    "aria-hidden": true,
  };
  if (kind === "credit_card") {
    return (
      <svg {...common}>
        <rect x="2" y="5" width="20" height="14" rx="2" />
        <path d="M2 10h20" />
      </svg>
    );
  }
  if (kind === "bank") {
    return (
      <svg {...common}>
        <path d="M3 10h18" />
        <path d="M5 10v7" />
        <path d="M9 10v7" />
        <path d="M15 10v7" />
        <path d="M19 10v7" />
        <path d="M3 17h18" />
        <path d="M12 3 3 8h18L12 3z" />
      </svg>
    );
  }
  if (kind === "e_wallet") {
    return (
      <svg {...common}>
        <rect x="5" y="2" width="14" height="20" rx="2" />
        <path d="M9 18h6" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  );
}

function splitTags(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((tag) => tag.replace(/^#/, "").trim())
    .filter(Boolean);
}

function unique(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

/** 金額一律放在句尾，方便和旁邊的數字欄互相改。 */
function withAmount(text: string, amount: string) {
  const without = text.replace(/(^|\s)\+?\d[\d,]*(?:\.\d+)?\s*$/, "").trim();
  if (!amount) return without;
  return without ? `${without} ${amount}` : amount;
}

function pickAccountId(accounts: LedgerAccount[], preferred: string | null) {
  if (preferred && accounts.some((account) => account.id === preferred)) return preferred;
  return accounts[0]?.id ?? null;
}

/**
 * 兩秒記一筆：模板只填表。有品項沒金額時，旁邊用數字鍵盤補金額。
 */
export function QuickEntry({ accounts, templates, defaultAccountId, today, embedded, onSaved, autoFocus }: Props) {
  const router = useRouter();
  const toast = useLedgerToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const composing = useRef(false);

  const [text, setText] = useState("");
  const [amountText, setAmountText] = useState("");
  const [splitAmount, setSplitAmount] = useState(false);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(pickAccountId(accounts, defaultAccountId));
  const [accountLocked, setAccountLocked] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [date, setDate] = useState(today);
  const [direction, setDirection] = useState<LedgerDirection>("expense");
  const [directionLocked, setDirectionLocked] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [categoryLocked, setCategoryLocked] = useState(false);
  const [toAccountId, setToAccountId] = useState<string | null>(null);
  // 從共用帳戶轉出時，預設是共用人（如媽媽）的錢；取消勾選代表轉出我自己的錢
  const [notFromShared, setNotFromShared] = useState(false);
  const [memo, setMemo] = useState("");
  const [extraTags, setExtraTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!autoFocus) return;
    // 等 modal 掛上後再聚焦，避免焦點停在 BODY
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [autoFocus]);

  const accountOpts = accounts.map((account) => ({
    id: account.id,
    name: account.name,
    pay_kind: account.pay_kind,
  }));
  const parsed = text.trim() ? parseQuickInput(text, accountOpts) : null;
  const effectiveDirection: LedgerDirection = directionLocked ? direction : (parsed?.direction ?? "expense");
  const parsedAccount = parsed?.account_id && accounts.some((item) => item.id === parsed.account_id) ? parsed.account_id : null;
  const effectiveAccountId = accountLocked
    ? accountId
    : (parsedAccount ?? pickAccountId(accounts, accountId ?? defaultAccountId));
  const account = accounts.find((item) => item.id === effectiveAccountId) ?? null;
  const sharedOwner = effectiveDirection === "transfer" ? (account?.shared_with ?? null) : null;
  const fromShared = sharedOwner != null && !notFromShared;
  const categoryOptions = effectiveDirection === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const effectiveCategory =
    categoryLocked && category
      ? category
      : effectiveDirection === "transfer"
        ? "其他"
        : (parsed?.category ?? categoryOptions[0]);
  const tags = unique([...(parsed?.tags ?? []), ...splitTags(extraTags)]);
  const showAmount = splitAmount || templateId != null || (parsed?.title != null && parsed.amount == null);
  const amount = amountText.trim() ? Number(amountText) : (parsed?.amount ?? null);

  function focusAmount() {
    window.setTimeout(() => amountRef.current?.focus(), 0);
  }

  function onTextChange(value: string) {
    setText(value);
    setError(null);
    if (document.activeElement === amountRef.current) return;
    const next = value.trim() ? parseQuickInput(value, accountOpts) : null;
    setAmountText(next?.amount != null ? String(next.amount) : "");
    if (next?.title && next.amount == null) setSplitAmount(true);
  }

  function onAmountChange(raw: string) {
    const clean = raw.replace(/[^\d]/g, "");
    setAmountText(clean);
    setSplitAmount(true);
    setText((prev) => withAmount(prev, clean));
  }

  function resetAfterSave() {
    setText("");
    setAmountText("");
    setSplitAmount(false);
    setTemplateId(null);
    setAccountId(pickAccountId(accounts, defaultAccountId));
    setAccountLocked(false);
    setAccountsOpen(false);
    setDirection("expense");
    setDirectionLocked(false);
    setCategory(null);
    setCategoryLocked(false);
    setToAccountId(null);
    setMemo("");
    setExtraTags("");
    setMoreOpen(false);
    setDate(today);
    // 手機立刻聚焦會把復原提示蓋住，只在桌面回到輸入框
    if (window.matchMedia("(min-width: 1024px)").matches) inputRef.current?.focus();
  }

  function applyTemplate(template: LedgerTemplate) {
    const amountPart = template.amount != null ? String(template.amount) : "";
    setText(amountPart ? `${template.name} ${amountPart}` : template.name);
    setAmountText(amountPart);
    setSplitAmount(true);
    setTemplateId(template.id);
    setDirection(template.direction);
    setDirectionLocked(true);
    setCategory(template.category);
    setCategoryLocked(true);
    if (template.account_id && accounts.some((item) => item.id === template.account_id)) {
      setAccountId(template.account_id);
      setAccountLocked(true);
    }
    setError(null);
    focusAmount();
  }

  async function createAccount(name: string, payKind: PayKind) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/ledger/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          pay_kind: payKind,
          use_for_ledger: true,
          use_for_stock: false,
          is_default_payment: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "建立失敗");
      router.refresh();
      window.dispatchEvent(new Event("ledger:changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "建立失敗");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (lock.current) return;
    setError(null);
    if (accounts.length === 0) {
      setError("請先建立付款方式");
      return;
    }
    if (amount == null || !Number.isFinite(amount) || amount <= 0) {
      setSplitAmount(true);
      setError("請補上金額");
      focusAmount();
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setMoreOpen(true);
      setError("請選擇日期");
      return;
    }
    if (effectiveDirection === "transfer") {
      if (!toAccountId) {
        setMoreOpen(true);
        setError("轉帳要選轉入帳戶");
        return;
      }
      if (toAccountId === effectiveAccountId) {
        setError("轉出與轉入不能是同一個帳戶");
        return;
      }
    }

    lock.current = true;
    setBusy(true);
    try {
      const res = await fetch("/api/ledger/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: parsed?.title ?? undefined,
          amount,
          direction: effectiveDirection,
          transaction_date: date,
          category: effectiveCategory,
          account_id: effectiveAccountId ?? undefined,
          to_account_id: effectiveDirection === "transfer" ? toAccountId : undefined,
          from_shared_owner: effectiveDirection === "transfer" ? fromShared : undefined,
          memo: memo.trim() || undefined,
          tags,
          template_id: templateId ?? undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; transaction?: { id: string } };
      if (!res.ok) throw new Error(data.error ?? "記帳失敗");
      const id = data.transaction?.id;
      const title = parsed?.title || effectiveCategory;
      if (id) toast.show({ id, label: `已記下 ${title} ${formatTwd(amount)}` });
      resetAfterSave();
      onSaved?.();
      router.refresh();
      window.dispatchEvent(new Event("ledger:changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "記帳失敗");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const submitLabel = effectiveDirection === "income" ? "記收入" : effectiveDirection === "transfer" ? "確認轉帳" : "記一筆";
  const moreBits: string[] = [];
  if (date !== today) moreBits.push(`${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`);
  if (effectiveDirection === "income") moreBits.push("收入");
  if (effectiveDirection === "transfer") moreBits.push("轉帳");
  if (categoryLocked && category) moreBits.push(category);
  if (memo.trim()) moreBits.push(memo.trim());
  if (tags.length) moreBits.push(tags.map((tag) => `#${tag}`).join(" "));

  const body = (
    <>
      <div className="relative mb-2 min-w-0">
        <div className="flex min-w-0 gap-2 overflow-x-auto pb-1 pr-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {templates.map((template) => (
            <button
              key={template.id}
              type="button"
              className={chipClass(templateId === template.id)}
              style={{ borderColor: templateId === template.id ? undefined : "var(--line)" }}
              onClick={() => applyTemplate(template)}
            >
              {template.name}
              {template.amount != null ? <span className="tabular-nums">{template.amount}</span> : null}
            </button>
          ))}
          <Link href="/ledger/settings#templates" className={chipClass(false)} style={{ borderColor: "var(--line)" }}>
            ＋
          </Link>
        </div>
        <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-white to-transparent" />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (composing.current) return;
          void submit();
        }}
        className="grid min-w-0 gap-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
              const next = parseQuickInput(inputRef.current?.value ?? "", accountOpts);
              if (next.title && next.amount == null) {
                setSplitAmount(true);
                focusAmount();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.nativeEvent.isComposing) e.preventDefault();
            }}
            enterKeyHint="done"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="便當 110、#代墊 午餐 120"
            aria-label="快速記帳"
            disabled={busy}
            className={`${field} min-w-[55%] flex-1`}
          />
          {showAmount ? (
            <span className="relative w-24 shrink-0">
              <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-400">$</span>
              <input
                ref={amountRef}
                value={amountText}
                onChange={(e) => onAmountChange(e.target.value)}
                inputMode="numeric"
                enterKeyHint="done"
                aria-label="金額"
                placeholder="金額"
                disabled={busy}
                className="min-h-11 w-full rounded-lg border bg-white py-0 pl-5 pr-2 text-right text-base tabular-nums"
              />
            </span>
          ) : null}
        </div>

        {accounts.length === 0 ? (
          <div className="grid gap-2">
            <Link href="/cash" className="btn btn-primary min-h-11">
              先建立付款方式
            </Link>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn min-h-11 px-2 text-sm" disabled={busy} onClick={() => void createAccount("錢包", "cash")}>
                錢包現金
              </button>
              <button type="button" className="btn min-h-11 px-2 text-sm" disabled={busy} onClick={() => void createAccount("信用卡", "credit_card")}>
                信用卡（家人支付）
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button type="button" className={`${segClass(accountsOpen)} max-w-[46%] truncate`} aria-expanded={accountsOpen} onClick={() => setAccountsOpen((open) => !open)}>
              <PayIcon kind={account?.pay_kind ?? null} />
              {account ? payLabel(account.pay_kind, account.name) : accounts[0].name}
            </button>
            <button type="submit" className="btn btn-primary min-h-11 flex-1 px-4 text-base" disabled={busy}>
              {busy ? "儲存中..." : amount != null && amount > 0 ? `${submitLabel} · ${formatTwd(amount)}` : submitLabel}
            </button>
          </div>
        )}

        {accountsOpen && accounts.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {accounts.map((item) => (
              <button
                key={item.id}
                type="button"
                className={segClass(item.id === effectiveAccountId)}
                onClick={() => {
                  setAccountId(item.id);
                  setAccountLocked(true);
                  setAccountsOpen(false);
                }}
              >
                <PayIcon kind={item.pay_kind} />
                {payLabel(item.pay_kind, item.name)}
              </button>
            ))}
          </div>
        ) : null}

        {text.trim() ? (
          <div className="flex flex-wrap gap-1.5">
            {parsed?.title ? <span className="badge">{parsed.title}</span> : null}
            <span className="badge">{effectiveCategory}</span>
            {account ? <span className="badge">{payLabel(account.pay_kind, account.name)}</span> : null}
            {tags.map((tag) => (
              <span key={tag} className="badge">
                #{tag}
              </span>
            ))}
          </div>
        ) : null}

        <button
          type="button"
          className="btn min-h-11 justify-start px-3 text-sm"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
        >
          <svg viewBox="0 0 20 20" className={`h-4 w-4 ${moreOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M5 8l5 5 5-5" />
          </svg>
          {moreOpen ? "收合" : "更多"}
          {moreBits.length > 0 ? <span className="truncate font-medium text-slate-500">{moreBits.join(" · ")}</span> : null}
        </button>

        {moreOpen ? (
          <div className="grid gap-3">
            <label className="grid gap-1 text-sm font-bold text-slate-600">
              日期
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} />
            </label>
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
                  className={segClass(effectiveDirection === value)}
                  onClick={() => {
                    setDirection(value);
                    setDirectionLocked(true);
                    setCategoryLocked(false);
                    setCategory(null);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {categoryOptions.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={segClass(effectiveCategory === item)}
                  onClick={() => {
                    setCategory(item);
                    setCategoryLocked(true);
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
            {effectiveDirection === "transfer" ? (
              <div className="flex flex-wrap gap-2">
                {accounts
                  .filter((item) => item.id !== effectiveAccountId)
                  .map((item) => (
                    <button key={item.id} type="button" className={segClass(toAccountId === item.id)} onClick={() => setToAccountId(item.id)}>
                      {item.name}
                    </button>
                  ))}
              </div>
            ) : null}
            {sharedOwner ? (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4" checked={fromShared} onChange={(e) => setNotFromShared(!e.target.checked)} />
                <span>
                  從{sharedOwner}的份轉出
                  <span className="ml-1 text-xs text-slate-500">（算我的收入，如零用錢）</span>
                </span>
              </label>
            ) : null}
            <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="備註" enterKeyHint="done" className={field} />
            <input value={extraTags} onChange={(e) => setExtraTags(e.target.value)} placeholder="其他標籤，以空白或逗號分隔" enterKeyHint="done" className={field} />
          </div>
        ) : null}

        {error ? <div className="text-sm font-bold text-red-700">{error}</div> : null}
      </form>
    </>
  );

  if (embedded) return <div className="min-w-0">{body}</div>;
  return <section className="panel min-w-0 p-3 lg:p-4">{body}</section>;
}

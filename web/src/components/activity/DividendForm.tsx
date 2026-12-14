"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Option = { id: string; label: string };

export function DividendForm({
  accounts,
  securities,
}: {
  accounts: Option[];
  securities: Option[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sharesHint, setSharesHint] = useState<number | null>(null);
  const today = new Date().toISOString().slice(0, 10);

  async function estimate(securityId: string, asOf: string) {
    if (!securityId) return;
    const res = await fetch(`/api/dividends/estimate?security_id=${securityId}&as_of=${asOf}`);
    const data = await res.json();
    if (res.ok) setSharesHint(Number(data.shares ?? 0));
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/dividends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          security_id: fd.get("security_id"),
          account_id: fd.get("account_id"),
          ex_date: fd.get("ex_date") || undefined,
          pay_date: fd.get("pay_date"),
          shares: fd.get("shares"),
          per_share: fd.get("per_share"),
          amount: fd.get("amount") || undefined,
          note: fd.get("note") || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "新增失敗");
      (e.target as HTMLFormElement).reset();
      setSharesHint(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "新增失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-3 p-4 md:grid-cols-2">
      <label className="grid gap-1 text-sm">
        <span className="font-bold text-slate-600">標的</span>
        <select
          name="security_id"
          required
          className="rounded-lg border px-3 py-2"
          onChange={(e) => {
            const pay = (e.currentTarget.form?.elements.namedItem("pay_date") as HTMLInputElement)?.value || today;
            estimate(e.target.value, pay);
          }}
        >
          <option value="">選擇股票</option>
          {securities.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-bold text-slate-600">入帳帳戶</span>
        <select name="account_id" required className="rounded-lg border px-3 py-2">
          <option value="">選擇帳戶</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.label}</option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-bold text-slate-600">除息日（選填）</span>
        <input name="ex_date" type="date" className="rounded-lg border px-3 py-2" />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-bold text-slate-600">入帳日</span>
        <input
          name="pay_date"
          type="date"
          required
          defaultValue={today}
          className="rounded-lg border px-3 py-2"
          onChange={(e) => {
            const sid = (e.currentTarget.form?.elements.namedItem("security_id") as HTMLSelectElement)?.value;
            if (sid) estimate(sid, e.target.value);
          }}
        />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-bold text-slate-600">股數</span>
        <input name="shares" type="number" step="1" min="0.0001" required className="rounded-lg border px-3 py-2" defaultValue={sharesHint ?? undefined} />
        {sharesHint != null ? (
          <span className="text-xs text-slate-500">迄日持股估算 {sharesHint.toLocaleString("zh-TW")} 股，請確認後再存</span>
        ) : null}
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-bold text-slate-600">每股配息</span>
        <input name="per_share" type="number" step="0.0001" min="0" required className="rounded-lg border px-3 py-2" />
      </label>
      <label className="grid gap-1 text-sm md:col-span-2">
        <span className="font-bold text-slate-600">總額（空白則自動股數×每股）</span>
        <input name="amount" type="number" step="1" min="0" className="rounded-lg border px-3 py-2" />
      </label>
      <input name="note" placeholder="備註" className="rounded-lg border px-3 py-2 md:col-span-2" />
      {error ? <p className="text-sm text-red-700 md:col-span-2">{error}</p> : null}
      <button type="submit" className="btn btn-primary md:col-span-2" disabled={busy}>
        {busy ? "入帳中..." : "確認入帳（會增加帳戶現金）"}
      </button>
    </form>
  );
}

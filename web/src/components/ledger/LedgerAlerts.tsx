"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CategoryStat, PendingRecurring } from "@/services/ledger";
import { formatTwd } from "@/lib/money";

function shortDate(iso: string) {
  const day = iso.slice(0, 10);
  const [, month, date] = day.split("-");
  if (!month || !date) return iso;
  return `${Number(month)}/${Number(date)}`;
}

function anomalyText(row: CategoryStat) {
  const amount = formatTwd(row.amount);
  if (row.avg_prev3 <= 0) {
    return `${row.category} 本月 ${amount}，近三月幾乎沒有這類支出`;
  }
  const pct = Math.round(((row.amount - row.avg_prev3) / row.avg_prev3) * 100);
  if (pct >= 0) return `${row.category} 本月 ${amount}，比近三月平均高 ${pct}%`;
  return `${row.category} 本月 ${amount}，比近三月平均低 ${Math.abs(pct)}%`;
}

/** 待確認的固定扣款，與花超近三月平均的分類。兩者都空就整塊不顯示。 */
export function LedgerAlerts({
  pending,
  anomalies,
}: {
  pending: PendingRecurring[];
  anomalies: CategoryStat[];
}) {
  const router = useRouter();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visible = pending.filter((item) => !hidden.has(`${item.rule.id}:${item.period}`));
  if (visible.length === 0 && anomalies.length === 0) return null;

  async function confirm(item: PendingRecurring, action: "post" | "skip") {
    const key = `${item.rule.id}:${item.period}`;
    setBusyKey(key);
    setError(null);
    setHidden((prev) => new Set(prev).add(key));
    try {
      const res = await fetch(`/api/ledger/recurring/${item.rule.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ period: item.period, action }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "操作失敗");
      router.refresh();
      window.dispatchEvent(new Event("ledger:changed"));
    } catch (err) {
      setHidden((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      setError(err instanceof Error ? err.message : "操作失敗");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="grid gap-2">
      {visible.map((item) => {
        const key = `${item.rule.id}:${item.period}`;
        const busy = busyKey === key;
        return (
          <div key={key} className="risk risk-warn">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="font-extrabold">{item.rule.title}</div>
                <div className="mt-0.5 text-sm text-slate-600">
                  {formatTwd(item.rule.amount)} · {shortDate(item.due_date)} · {item.rule.category}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn btn-primary min-h-11 px-3 text-sm"
                  disabled={busy}
                  onClick={() => void confirm(item, "post")}
                >
                  入帳
                </button>
                <button
                  type="button"
                  className="btn min-h-11 px-3 text-sm"
                  disabled={busy}
                  onClick={() => void confirm(item, "skip")}
                >
                  略過
                </button>
              </div>
            </div>
          </div>
        );
      })}

      {anomalies.map((row) => (
        <div key={row.category} className="risk">
          <div className="text-sm font-bold text-slate-700">{anomalyText(row)}</div>
        </div>
      ))}

      {error ? <div className="text-sm font-bold text-red-700">{error}</div> : null}
    </section>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatTwd, formatNumber } from "@/lib/money";
import { formatDate } from "@/lib/dates";

type Row = {
  id: string;
  trade_date: Date | string;
  side: string;
  symbol: string;
  security_name: string | null;
  quantity: string;
  price: string;
  reason: string | null;
  note: string | null;
};

export function JournalList({ rows }: { rows: Row[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(id: string, form: HTMLFormElement) {
    setBusy(true);
    const fd = new FormData(form);
    await fetch(`/api/trades/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: fd.get("reason") ?? "", note: fd.get("note") ?? "" }),
    });
    setEditing(null);
    setBusy(false);
    router.refresh();
  }

  if (rows.length === 0) {
    return <p className="p-4 text-sm text-slate-500">尚無交易理由或筆記。新增交易時可填「決策原因」。</p>;
  }

  return (
    <div className="divide-y divide-slate-100">
      {rows.map((t) => (
        <div key={t.id} className="px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
            <div>
              <div className="font-extrabold">
                {t.symbol} {t.security_name ?? ""} · {t.side === "buy" ? "買入" : "賣出"}
              </div>
              <div className="text-xs text-slate-500">
                {formatDate(t.trade_date)} · {formatNumber(t.quantity, 0)} 股 @ {formatTwd(t.price)}
              </div>
            </div>
            <button type="button" className="btn min-h-8 px-2 text-xs" onClick={() => setEditing(editing === t.id ? null : t.id)}>
              {editing === t.id ? "取消" : "編輯"}
            </button>
          </div>
          {editing === t.id ? (
            <form
              className="mt-2 grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                save(t.id, e.currentTarget);
              }}
            >
              <input name="reason" defaultValue={t.reason ?? ""} placeholder="決策原因" className="rounded-lg border px-3 py-2 text-sm" />
              <textarea name="note" defaultValue={t.note ?? ""} placeholder="日記／回顧" rows={2} className="rounded-lg border px-3 py-2 text-sm" />
              <button type="submit" className="btn btn-primary min-h-8 px-3 text-xs" disabled={busy}>
                儲存
              </button>
            </form>
          ) : (
            <div className="mt-2 space-y-1 text-sm">
              {t.reason ? <p><span className="text-slate-400">理由</span> {t.reason}</p> : null}
              {t.note ? <p className="whitespace-pre-wrap text-slate-600">{t.note}</p> : null}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

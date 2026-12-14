"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatDateTime } from "@/lib/dates";
import type { AlertEvent, AlertRule } from "@/services/alerts";

type Option = { id: string; label: string };

const TYPE_LABEL: Record<string, string> = {
  ma_cross: "均線",
  price: "到價",
  dca: "定額日",
  stale_price: "股價過期",
};

export function AlertManager({
  rules,
  events,
  securities,
}: {
  rules: AlertRule[];
  events: AlertEvent[];
  securities: Option[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState("ma_cross");

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    const ruleType = String(fd.get("rule_type"));
    const params: Record<string, unknown> = {};
    if (ruleType === "ma_cross") {
      params.period = Number(fd.get("period") || 5);
      params.direction = fd.get("direction") || "below";
    } else if (ruleType === "price") {
      params.op = fd.get("op") || "lte";
      params.price = Number(fd.get("price"));
    } else if (ruleType === "dca") {
      params.day_of_month = Number(fd.get("day_of_month"));
    } else {
      params.days = Number(fd.get("days") || 3);
    }
    try {
      const res = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rule_type: ruleType,
          security_id: fd.get("security_id") || null,
          params,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "新增失敗");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "新增失敗");
    } finally {
      setBusy(false);
    }
  }

  async function patch(body: object) {
    await fetch("/api/alerts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    router.refresh();
  }

  async function scan() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/alerts/evaluate", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "掃描失敗");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "掃描失敗");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={scan} disabled={busy}>
          {busy ? "掃描中..." : "立即掃描"}
        </button>
        <button
          type="button"
          className="btn min-h-9 px-3 text-sm"
          onClick={async () => {
            await fetch("/api/alerts/events", { method: "PATCH" });
            router.refresh();
          }}
        >
          全部標為已讀
        </button>
      </div>
      {error ? <p className="text-sm text-red-700">{error}</p> : null}

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">新增規則</h2>
            <div className="panel-note">標的空白 = 套用全部持股。通知目前僅站內。</div>
          </div>
        </div>
        <form onSubmit={create} className="grid gap-3 p-4 md:grid-cols-2">
          <select name="rule_type" className="rounded-lg border px-3 py-2" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="ma_cross">跌破／站上均線</option>
            <option value="price">到價</option>
            <option value="dca">定額扣款日</option>
            <option value="stale_price">股價過期</option>
          </select>
          <select name="security_id" className="rounded-lg border px-3 py-2">
            <option value="">全部持股</option>
            {securities.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
          {type === "ma_cross" ? (
            <>
              <select name="period" className="rounded-lg border px-3 py-2" defaultValue="5">
                <option value="5">MA5</option>
                <option value="20">MA20</option>
              </select>
              <select name="direction" className="rounded-lg border px-3 py-2" defaultValue="below">
                <option value="below">跌破</option>
                <option value="above">站上</option>
              </select>
            </>
          ) : null}
          {type === "price" ? (
            <>
              <select name="op" className="rounded-lg border px-3 py-2">
                <option value="lte">低於等於</option>
                <option value="gte">高於等於</option>
              </select>
              <input name="price" type="number" step="0.01" required placeholder="價格" className="rounded-lg border px-3 py-2" />
            </>
          ) : null}
          {type === "dca" ? (
            <input name="day_of_month" type="number" min={1} max={28} required placeholder="每月幾號" className="rounded-lg border px-3 py-2" />
          ) : null}
          {type === "stale_price" ? (
            <input name="days" type="number" min={1} defaultValue={3} className="rounded-lg border px-3 py-2" />
          ) : null}
          <button type="submit" className="btn btn-primary md:col-span-2" disabled={busy}>新增</button>
        </form>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h2 className="panel-title">規則</h2>
        </div>
        <div className="divide-y divide-slate-100">
          {rules.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <div>
                <div className="font-extrabold">
                  {TYPE_LABEL[r.rule_type] ?? r.rule_type} · {r.symbol ?? "全部持股"}
                </div>
                <div className="text-xs text-slate-500">{JSON.stringify(r.params)}</div>
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn min-h-8 px-2 text-xs" onClick={() => patch({ id: r.id, enabled: !r.enabled })}>
                  {r.enabled ? "停用" : "啟用"}
                </button>
                <button type="button" className="btn min-h-8 px-2 text-xs" onClick={() => patch({ id: r.id, delete: true })}>
                  刪除
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h2 className="panel-title">通知紀錄</h2>
        </div>
        {events.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">尚無觸發。可按「立即掃描」測試。</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {events.map((ev) => (
              <div key={ev.id} className="px-4 py-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold">{ev.title}</span>
                  {!ev.read_at ? <span className="badge badge-warn">未讀</span> : null}
                </div>
                <p className="mt-1 text-slate-600">{ev.message}</p>
                <p className="mt-0.5 text-xs text-slate-400">{formatDateTime(ev.created_at)}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

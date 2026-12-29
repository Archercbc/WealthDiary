"use client";

import { useMemo, useState } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from "recharts";
import { formatTwd, toNumber } from "@/lib/money";
import { formatDate, formatMonthLabel } from "@/lib/dates";

export type CashFlowItem = {
  id: string;
  flow_date: string;
  flow_type: "transfer" | "deposit" | "withdrawal";
  amount: string;
  note: string | null;
  title: string | null;
  from_account_name: string | null;
  to_account_name: string | null;
  from_shared_with?: string | null;
  to_shared_with?: string | null;
  /** 共用帳戶裡共用人（如媽媽）的錢：不算進我的入金／提領 */
  for_shared_owner?: boolean;
};

/** 共用人從共同戶轉到我的帳戶：轉入後算我的資產，如零用錢 */
function isGiftToMe(f: CashFlowItem) {
  return f.for_shared_owner === true && f.flow_type === "transfer" && !!f.from_shared_with && !f.to_shared_with;
}

const RANGES = [
  { id: "3m", label: "近 3 個月", months: 3 },
  { id: "6m", label: "近 6 個月", months: 6 },
  { id: "1y", label: "近 1 年", months: 12 },
  { id: "all", label: "全部", months: null },
] as const;

function fmtW(v: number) {
  return `${(v / 10000).toFixed(1)}萬`;
}

function FlowTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color: string }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg">
      <div className="mb-1 font-bold">{label}</div>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2">
          <i className="h-2 w-2 rounded" style={{ background: p.color }} />
          {p.name} {formatTwd(p.value)}
        </div>
      ))}
    </div>
  );
}

function FlowRow({ f }: { f: CashFlowItem }) {
  const account =
    f.flow_type === "deposit"
      ? f.to_account_name
      : f.flow_type === "withdrawal"
        ? f.from_account_name
        : `${f.from_account_name ?? "—"} → ${f.to_account_name ?? "—"}`;
  return (
    <div className="flex items-start justify-between gap-2 border-b border-slate-50 py-2.5 last:border-0">
      <div className="min-w-0">
        <div className="text-sm font-semibold">{formatDate(f.flow_date)}</div>
        <div className="truncate text-xs text-slate-500">
          {account}
          {f.note ? ` · ${f.note}` : f.title ? ` · ${f.title}` : ""}
        </div>
      </div>
      <div className="shrink-0 font-bold tabular-nums">
        {/* 共用人清單混著入金與提領，用正負號區分 */}
        {f.for_shared_owner ? (f.flow_type === "deposit" ? "+" : f.flow_type === "withdrawal" ? "−" : "") : ""}
        {formatTwd(f.amount)}
      </div>
    </div>
  );
}

/** 入金 / 提領 / 轉帳分欄 + 月度長條圖 + 時間篩選 */
export function CashFlowBoard({ flows }: { flows: CashFlowItem[] }) {
  const [range, setRange] = useState<(typeof RANGES)[number]["id"]>("1y");

  const filtered = useMemo(() => {
    const spec = RANGES.find((r) => r.id === range)!;
    if (spec.months == null) return flows;
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - spec.months);
    const iso = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, "0")}-${String(cutoff.getDate()).padStart(2, "0")}`;
    return flows.filter((f) => f.flow_date >= iso);
  }, [flows, range]);

  // 共用人自己的入出金另外列；轉到我帳戶的零用錢算我的轉帳
  const shared = filtered.filter((f) => f.for_shared_owner && !isGiftToMe(f));
  const mine = useMemo(
    () => filtered.filter((f) => !f.for_shared_owner || isGiftToMe(f)),
    [filtered]
  );

  const deposit = mine.filter((f) => f.flow_type === "deposit");
  const withdrawal = mine.filter((f) => f.flow_type === "withdrawal");
  const transfer = mine.filter((f) => f.flow_type === "transfer");

  const sum = (list: CashFlowItem[]) => list.reduce((s, f) => s + toNumber(f.amount), 0);
  const inTotal = sum(deposit);
  const outTotal = sum(withdrawal);
  const xferTotal = sum(transfer);

  const chartData = useMemo(() => {
    const map = new Map<string, { name: string; 入金: number; 提領: number; 轉帳: number }>();
    for (const f of mine) {
      const name = formatMonthLabel(f.flow_date);
      const row = map.get(name) ?? { name, 入金: 0, 提領: 0, 轉帳: 0 };
      const n = toNumber(f.amount);
      if (f.flow_type === "deposit") row.入金 += n;
      else if (f.flow_type === "withdrawal") row.提領 += n;
      else row.轉帳 += n;
      map.set(name, row);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [mine]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 px-4 pt-3">
        {RANGES.map((r) => (
          <button
            key={r.id}
            type="button"
            className={`btn min-h-8 px-3 text-xs ${range === r.id ? "btn-primary" : ""}`}
            onClick={() => setRange(r.id)}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="grid gap-2 px-4 sm:grid-cols-3">
        <div className="rounded-xl border bg-slate-50 px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">入金</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums">{formatTwd(inTotal)}</div>
          <div className="text-xs text-slate-400">{deposit.length} 筆</div>
        </div>
        <div className="rounded-xl border bg-slate-50 px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">提領</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums">{formatTwd(outTotal)}</div>
          <div className="text-xs text-slate-400">{withdrawal.length} 筆</div>
        </div>
        <div className="rounded-xl border bg-slate-50 px-4 py-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-xs font-bold text-slate-500">轉帳</div>
          <div className="mt-1 text-lg font-extrabold tabular-nums">{formatTwd(xferTotal)}</div>
          <div className="text-xs text-slate-400">{transfer.length} 筆 · 帳戶間移動</div>
        </div>
      </div>

      <div className="px-3 pb-1">
        {chartData.length === 0 ? (
          <p className="px-1 py-6 text-center text-sm text-slate-400">這段期間沒有資金流</p>
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={chartData} barCategoryGap="22%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={fmtW} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={48} />
              <Tooltip content={<FlowTooltip />} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="入金" fill="#0f766e" radius={[3, 3, 0, 0]} />
              <Bar dataKey="提領" fill="#b42318" radius={[3, 3, 0, 0]} />
              <Bar dataKey="轉帳" fill="#64748b" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="grid gap-4 border-t border-slate-100 p-4 lg:grid-cols-3">
        <section>
          <h3 className="mb-1 text-sm font-extrabold">入金</h3>
          {deposit.length === 0 ? <p className="text-xs text-slate-400">無</p> : deposit.map((f) => <FlowRow key={f.id} f={f} />)}
        </section>
        <section>
          <h3 className="mb-1 text-sm font-extrabold">提領</h3>
          {withdrawal.length === 0 ? <p className="text-xs text-slate-400">無</p> : withdrawal.map((f) => <FlowRow key={f.id} f={f} />)}
        </section>
        <section>
          <h3 className="mb-1 text-sm font-extrabold">轉帳</h3>
          {transfer.length === 0 ? <p className="text-xs text-slate-400">無</p> : transfer.map((f) => <FlowRow key={f.id} f={f} />)}
        </section>
      </div>

      {shared.length > 0 ? (
        <details className="border-t border-slate-100 px-4 py-3">
          <summary className="cursor-pointer text-sm font-extrabold">
            共用人的資金流 {shared.length} 筆
            <span className="ml-2 text-xs font-normal text-slate-500">不計入上方入金／提領，也不算我的資產</span>
          </summary>
          <div className="mt-2">
            {shared.map((f) => (
              <FlowRow key={f.id} f={f} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

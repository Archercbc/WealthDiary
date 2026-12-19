"use client";

import type { CategoryStat, LedgerSummary } from "@/services/ledger";
import { formatTwd } from "@/lib/money";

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

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric min-h-0 p-3 lg:min-h-[118px] lg:p-4">
      <div className="metric-label">{label}</div>
      <div className="metric-value text-xl lg:text-[28px]">{value}</div>
    </div>
  );
}

/** 記帳首頁只看本月花費，並拆成現金與刷卡。 */
export function BudgetGauge({ summary }: { summary: LedgerSummary }) {
  return (
    <section className="panel px-3 py-2.5 lg:p-5">
      <div className="text-xs font-bold text-slate-500 lg:text-sm">本月花費</div>
      <div className="mt-1 text-[1.65rem] font-extrabold leading-none tabular-nums text-slate-900 lg:text-4xl">
        {formatTwd(summary.spent)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Metric label="現金" value={formatTwd(summary.cash_spent)} />
        <Metric label="刷卡" value={formatTwd(summary.credit_card_spent)} />
      </div>
    </section>
  );
}

/** 分類長條。跟花費卡拆開，手機才不會把快速輸入擠到畫面外。 */
export function CategoryBreakdown({ categories }: { categories: CategoryStat[] }) {
  const rows = categories.filter((c) => c.amount > 0);
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((c) => c.amount), 1);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">分類支出</h2>
          <div className="panel-note">現金與刷卡都算在本月花費</div>
        </div>
      </div>
      <ul className="grid gap-3 p-4">
        {rows.map((row) => (
          <li key={row.category}>
            <div className="mb-1 flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2 font-bold">
                <i className="h-2.5 w-2.5 rounded-full" style={{ background: DOT[row.category] ?? "#64748b" }} />
                {row.category}
              </span>
              <span className="tabular-nums font-bold">{formatTwd(row.amount)}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full" style={{ width: `${(row.amount / max) * 100}%`, background: DOT[row.category] ?? "#64748b" }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

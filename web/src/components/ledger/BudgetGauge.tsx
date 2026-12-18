"use client";

import { useState } from "react";
import Link from "next/link";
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

function barColor(progress: number) {
  if (progress > 1) return "var(--red)";
  if (progress >= 0.7) return "var(--amber)";
  return "var(--teal)";
}

/** 今日可用 = 今天的額度 − 今天已花。剩餘預算已含今天的花費，不能再減一次。 */
function todayLeft(summary: LedgerSummary) {
  return summary.today_budget - summary.today_spent;
}

function MiniStat({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-lg border bg-white px-3 py-2.5" style={{ borderColor: "var(--line)" }}>
      <div className="text-xs font-bold text-slate-500">{label}</div>
      <div className={`mt-0.5 text-base font-extrabold tabular-nums ${warn ? "text-[var(--red)]" : "text-slate-900"}`}>
        {value}
      </div>
    </div>
  );
}

function DetailStats({ summary }: { summary: LedgerSummary }) {
  return (
    <div className="grid gap-2">
      {/* 四格剛好 2x2；今日超支只留在上方大數字，避免重複 */}
      <div className="grid grid-cols-2 gap-2">
        <MiniStat label="未來 7 天可用" value={formatTwd(summary.weekly_allowance)} />
        <MiniStat label="今日已花" value={formatTwd(summary.today_spent)} />
        <MiniStat label="刷卡（家人支付）" value={formatTwd(summary.credit_card_spent)} />
        <MiniStat label="本月收入" value={formatTwd(summary.income)} />
      </div>
      {summary.income > 0 ? <MiniStat label="本月結餘" value={formatTwd(summary.balance)} warn={summary.balance < 0} /> : null}
    </div>
  );
}

/** 手機一列就好，桌面右欄才展開成完整預算卡。 */
export function BudgetGauge({ summary }: { summary: LedgerSummary }) {
  const [open, setOpen] = useState(false);
  const left = todayLeft(summary);
  const overToday = left < 0;
  const overMonth = summary.budget > 0 && summary.remaining < 0;
  const pct = summary.budget > 0 ? Math.round(summary.progress * 100) : 0;
  const width = summary.budget > 0 ? Math.min(Math.max(summary.progress, 0), 1) * 100 : 0;
  const muted = `未來 7 天 ${formatTwd(summary.weekly_allowance)} · 今日已花 ${formatTwd(summary.today_spent)} · 刷卡 ${formatTwd(summary.credit_card_spent)}`;

  return (
    <>
      <section className="panel px-3 py-2.5 lg:hidden">
        {summary.budget <= 0 ? (
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-extrabold">尚未設定預算</div>
            <Link href="/ledger/settings" className="btn btn-primary min-h-11 px-3 text-sm">
              設定預算
            </Link>
          </div>
        ) : (
          <>
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-slate-500">{overToday ? "今日超支" : "今日可用"}</div>
                <div className={`text-[1.65rem] font-extrabold leading-none tabular-nums ${overToday ? "text-[var(--red)]" : "text-[var(--teal)]"}`}>
                  {formatTwd(Math.abs(left))}
                </div>
              </div>
              <div className="pb-0.5 text-xs font-bold text-slate-500">剩餘 {summary.days_left} 天</div>
            </div>
            <div className={`mt-1 text-xs font-bold tabular-nums ${overMonth ? "text-[var(--red)]" : "text-slate-600"}`}>
              本月剩餘 {formatTwd(summary.remaining)} / 預算 {formatTwd(summary.budget)}
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={Math.max(pct, 0)} aria-valuemin={0} aria-valuemax={100} aria-label="本月預算使用率">
              <div className="h-full rounded-full" style={{ width: `${width}%`, background: barColor(summary.progress) }} />
            </div>
            <button type="button" className="mt-0.5 flex min-h-11 w-full items-center text-left text-xs font-bold text-slate-500" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
              <span className="truncate">{open ? "收合" : muted}</span>
            </button>
            {open ? <DetailStats summary={summary} /> : null}
          </>
        )}
      </section>

      <section className="panel hidden p-4 sm:p-5 lg:block">
        {summary.budget <= 0 ? (
          <>
            <div className="text-sm font-bold text-slate-500">本月剩餘可用</div>
            <div className="mt-1 text-2xl font-extrabold">尚未設定預算</div>
            <Link href="/ledger/settings" className="btn btn-primary mt-4 min-h-11 px-4">
              設定每月預算
            </Link>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="text-sm font-bold text-slate-500">{overToday ? "今日超支" : "今日可用"}</div>
              <Link href="/ledger/settings" className="text-sm font-bold text-teal-800">
                調整預算
              </Link>
            </div>
            <div className={`mt-1 text-4xl font-extrabold tabular-nums ${overToday ? "text-[var(--red)]" : "text-[var(--teal)]"}`}>
              {formatTwd(Math.abs(left))}
            </div>
            <div className="mt-2 text-sm font-bold tabular-nums text-slate-600">
              本月剩餘 {formatTwd(summary.remaining)} / 預算 {formatTwd(summary.budget)} · 剩餘 {summary.days_left} 天
            </div>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={Math.max(pct, 0)} aria-valuemin={0} aria-valuemax={100} aria-label="本月預算使用率">
              <div className="h-full rounded-full" style={{ width: `${width}%`, background: barColor(summary.progress) }} />
            </div>
            <div className="mt-4">
              <DetailStats summary={summary} />
            </div>
          </>
        )}
      </section>
    </>
  );
}

/** 分類長條。跟預算卡拆開，手機才不會把快速輸入擠到畫面外。 */
export function CategoryBreakdown({ categories }: { categories: CategoryStat[] }) {
  const rows = categories.filter((c) => c.amount > 0);
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((c) => c.amount), 1);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">分類支出</h2>
          <div className="panel-note">含刷卡（家人支付），這部分不扣預算</div>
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

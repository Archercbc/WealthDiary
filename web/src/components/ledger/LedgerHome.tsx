"use client";

import { useEffect, useState } from "react";
import type { LedgerAccount, LedgerSummary, LedgerTemplate, LedgerTransaction } from "@/services/ledger";
import { BudgetGauge, CategoryBreakdown } from "@/components/ledger/BudgetGauge";
import { QuickEntry } from "@/components/ledger/QuickEntry";
import { RecentList } from "@/components/ledger/RecentList";
import { LedgerAlerts } from "@/components/ledger/LedgerAlerts";
import { SkeletonBar, SkeletonListPanel, SkeletonPanel } from "@/components/ui/Skeleton";

function taipeiToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

type HomeData = {
  summary: LedgerSummary;
  accounts: LedgerAccount[];
  templates: LedgerTemplate[];
  defaultAccountId: string | null;
  transactions: LedgerTransaction[];
};

async function readJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "讀取失敗");
  return data;
}

/** 先畫出記帳頁，資料稍後再補，避免啟動畫面一直等資料庫。 */
export function LedgerHome() {
  const today = taipeiToday();
  const month = today.slice(0, 7);
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        // 循序讀取：同一時間只打一個會查資料庫的請求
        const summary = await readJson<LedgerSummary>("/api/ledger/summary");
        const options = await readJson<{
          accounts: LedgerAccount[];
          templates: LedgerTemplate[];
          default_account_id: string | null;
        }>("/api/ledger/options");
        const tx = await readJson<{ transactions: LedgerTransaction[] }>(
          `/api/ledger/transactions?month=${month}&limit=20`
        );
        if (cancelled) return;
        setData({
          summary,
          accounts: options.accounts,
          templates: options.templates,
          defaultAccountId: options.default_account_id,
          transactions: tx.transactions,
        });
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "讀取失敗");
      }
    }

    void load();
    // 記一筆、對帳、復原之後重新抓，不必整頁重載
    const onChanged = () => void load();
    window.addEventListener("ledger:changed", onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("ledger:changed", onChanged);
    };
  }, [month]);

  if (error && !data) {
    return (
      <div className="space-y-4">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">記帳</h1>
        <div className="text-amber-700">{error}</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-w-0 space-y-3 lg:space-y-5">
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">記帳</h1>
        <SkeletonBar className="h-7 w-28" />
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:grid-rows-[auto_auto_auto_1fr] lg:gap-5">
          <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
            <SkeletonBar className="h-36 w-full rounded-lg lg:h-64" />
          </div>
          <div className="lg:col-start-1 lg:row-start-1 lg:self-start">
            <SkeletonPanel bodyClassName="h-28" />
          </div>
          <div className="lg:col-start-1 lg:row-span-4 lg:row-start-2 lg:self-start">
            <SkeletonListPanel rows={4} />
          </div>
        </div>
      </div>
    );
  }

  const showAlerts = data.summary.pending_recurring.length > 0 || data.summary.anomalies.length > 0;
  const showCats = data.summary.categories.some((row) => row.amount > 0);
  const catsRow = showAlerts ? "lg:row-start-4" : "lg:row-start-3";

  return (
    <div className="min-w-0 space-y-2 lg:space-y-5">
      <div>
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">記帳</h1>
        <div className="mt-1 text-sm text-slate-500">本月花費分成現金與刷卡。記一筆只要項目加金額，例如「午餐 120」</div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-2 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:grid-rows-[auto_auto_auto_1fr] lg:gap-5">
        <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
          <BudgetGauge summary={data.summary} />
        </div>
        <div className="min-w-0 lg:col-start-1 lg:row-start-1 lg:self-start">
          <QuickEntry
            accounts={data.accounts}
            templates={data.templates}
            defaultAccountId={data.defaultAccountId}
            today={today}
          />
        </div>
        {showAlerts ? (
          <div className="min-w-0 lg:col-start-2 lg:row-start-3 lg:self-start">
            <LedgerAlerts pending={data.summary.pending_recurring} anomalies={data.summary.anomalies} />
          </div>
        ) : null}
        <div className="min-w-0 lg:col-start-1 lg:row-span-4 lg:row-start-2 lg:self-start">
          <RecentList
            transactions={data.transactions}
            accounts={data.accounts}
            heading="最近紀錄"
            actionHref="/ledger/history"
            actionLabel="全部明細"
          />
        </div>
        {showCats ? (
          <div className={`min-w-0 lg:col-start-2 lg:self-start ${catsRow}`}>
            <CategoryBreakdown categories={data.summary.categories} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

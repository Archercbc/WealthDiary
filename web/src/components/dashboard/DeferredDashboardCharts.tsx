"use client";

import dynamic from "next/dynamic";
import { LazyMount } from "@/components/ui/LazyMount";
import type { AccountCashShare, DashboardSummary } from "@/services/dashboard";
import type { Holding } from "@/services/holdings";

const Charts = dynamic(
  () => import("@/components/dashboard/DashboardCharts").then((m) => m.DashboardCharts),
  { ssr: false, loading: () => <div className="h-[420px] rounded-xl bg-slate-50" /> }
);

type Props = {
  monthlyTrend: DashboardSummary["monthly_trend"];
  holdings: Holding[];
  accounts: AccountCashShare[];
  totalCash: number;
  totalEquity: number;
};

/** 捲入視窗才載入 Recharts，避免擋住首屏 */
export function DeferredDashboardCharts(props: Props) {
  return (
    <LazyMount minHeight={900}>
      <Charts {...props} />
    </LazyMount>
  );
}

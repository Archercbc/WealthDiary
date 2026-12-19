"use client";

import { usePathname } from "next/navigation";
import { PriceUpdateButton } from "@/components/dashboard/PriceUpdateButton";
import { useQuickActions } from "@/components/layout/QuickActions";

/** 頂欄動作。手機只留更新股價；記一筆／交易／資金流改由底部 ＋ 開啟。 */
export function TopBarActions() {
  const pathname = usePathname();
  const { openLedger, openTrade, openFlow } = useQuickActions();
  const onLedger = pathname === "/ledger" || pathname.startsWith("/ledger/");

  return (
    <div className="flex shrink-0 items-center gap-2">
      <button
        className={`btn hidden min-h-9 shrink-0 px-2.5 text-sm lg:inline-flex ${onLedger ? "btn-primary" : ""}`}
        type="button"
        onClick={openLedger}
      >
        記一筆
      </button>
      <button
        className={`btn hidden min-h-9 shrink-0 px-2.5 text-sm lg:inline-flex ${onLedger ? "" : "btn-primary"}`}
        type="button"
        onClick={openTrade}
      >
        新增交易
      </button>
      <button className="btn hidden min-h-9 shrink-0 px-2.5 text-sm lg:inline-flex" type="button" onClick={openFlow}>
        新增資金流
      </button>
      <PriceUpdateButton />
    </div>
  );
}

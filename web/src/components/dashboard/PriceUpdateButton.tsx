"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatDateTime, formatIsoDate } from "@/lib/dates";
import type { PriceStatus } from "@/services/prices";

type Props = {
  initialStatus: PriceStatus;
};

/**
 * 更新盤後價。屬於次要操作，所以只呈現一顆小按鈕 + 一行狀態，
 * 詳細成功／失敗檔數改由 toast 呈現。
 */
export function PriceUpdateButton({ initialStatus }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(initialStatus);
  const [toast, setToast] = useState<string | null>(null);

  async function handleUpdate() {
    setLoading(true);
    setToast(null);
    try {
      const res = await fetch("/api/prices/update", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "更新失敗");

      setStatus({
        last_updated_at: data.updated_at,
        last_price_date: data.price_date,
        priced_count: status.total_count,
        total_count: status.total_count,
        source_label: "TWSE / TPEx 盤後",
      });
      setToast(`已更新 ${data.updated} 檔，失敗 ${data.failed} 檔`);
      router.refresh();
      window.setTimeout(() => setToast(null), 4000);
    } catch (e) {
      setToast(e instanceof Error ? e.message : "更新失敗");
    } finally {
      setLoading(false);
    }
  }

  const lastUpdatedLabel = status.last_updated_at
    ? formatDateTime(status.last_updated_at)
    : status.last_price_date
      ? formatIsoDate(status.last_price_date)
      : "尚未更新";
  const allPriced = status.priced_count === status.total_count && status.total_count > 0;

  return (
    <>
      <button
        className="btn min-h-9 px-3 text-sm font-semibold text-slate-600"
        onClick={handleUpdate}
        disabled={loading}
        title={`${status.priced_count}/${status.total_count} 檔有價 · 最後更新 ${lastUpdatedLabel} · 來源 ${status.source_label ?? "初始匯入 / 手動"}`}
      >
        <span className={`inline-block h-1.5 w-1.5 rounded-full ${allPriced ? "bg-teal-600" : "bg-amber-500"}`} />
        {loading ? "更新中..." : "更新股價"}
        <span className="text-xs font-normal text-slate-400">{lastUpdatedLabel}</span>
      </button>

      {toast ? (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg bg-slate-900 px-4 py-3 text-white shadow-xl">
          <div className="font-bold">股價更新</div>
          <div className="mt-1 text-sm text-slate-300">{toast}</div>
        </div>
      ) : null}
    </>
  );
}

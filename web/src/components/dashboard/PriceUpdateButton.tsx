"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatDateTime, formatIsoDate } from "@/lib/dates";
import type { PriceStatus } from "@/services/prices";

type Props = {
  /** 未提供時掛載後自行向 /api/prices/status 取狀態（放在頂部 nav 的用法） */
  initialStatus?: PriceStatus;
};

const EMPTY_STATUS: PriceStatus = {
  last_updated_at: null,
  last_price_date: null,
  priced_count: 0,
  total_count: 0,
  source_label: null,
};

/**
 * 更新盤後價。屬於次要操作，所以只呈現一顆小按鈕 + 一行狀態，
 * 詳細成功／失敗檔數改由 toast 呈現。
 */
export function PriceUpdateButton({ initialStatus }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(initialStatus ?? EMPTY_STATUS);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (initialStatus) return;
    let cancelled = false;
    fetch("/api/prices/status")
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.status) setStatus(d.status);
      })
      .catch(() => {
        /* 狀態讀取失敗不影響按鈕可用性 */
      });
    return () => {
      cancelled = true;
    };
  }, [initialStatus]);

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
  // 狀態尚未載入時不要顯示「尚未更新」，避免閃一下錯誤資訊
  const loaded = status.total_count > 0 || status.last_updated_at != null;

  return (
    <>
      <button
        className="btn min-h-11 px-2.5 text-sm font-semibold text-slate-600 lg:min-h-9"
        onClick={handleUpdate}
        disabled={loading}
        title={
          loaded
            ? `${status.priced_count}/${status.total_count} 檔有價 · 最後更新 ${lastUpdatedLabel} · 來源 ${status.source_label ?? "初始匯入 / 手動"}`
            : "更新盤後股價"
        }
      >
        <span
          className={`inline-block h-1.5 w-1.5 rounded-full ${
            !loaded ? "bg-slate-300" : allPriced ? "bg-teal-600" : "bg-amber-500"
          }`}
        />
        {loading ? (
          "更新中"
        ) : (
          <>
            <span className="hidden sm:inline">更新股價</span>
            <span className="sm:hidden">股價</span>
          </>
        )}
        {loaded ? (
          <span className="hidden text-xs font-normal text-slate-400 sm:inline">{lastUpdatedLabel}</span>
        ) : null}
      </button>

      {toast ? (
        <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-50 max-w-sm rounded-lg bg-slate-900 px-4 py-3 text-white shadow-xl lg:bottom-5 lg:right-5">
          <div className="font-bold">股價更新</div>
          <div className="mt-1 text-sm text-slate-300">{toast}</div>
        </div>
      ) : null}
    </>
  );
}

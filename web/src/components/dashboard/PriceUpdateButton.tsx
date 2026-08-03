"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatDateTime, formatIsoDate } from "@/lib/dates";
import type { PriceStatus } from "@/services/prices";

type Props = {
  initialStatus: PriceStatus;
};

type LastResult = { updated: number; failed: number } | null;

/**
 * 首頁核心操作：更新盤後價，並持續顯示來源 / 成功失敗檔數。
 */
export function PriceUpdateButton({ initialStatus }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(initialStatus);
  const [lastResult, setLastResult] = useState<LastResult>(null);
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
      setLastResult({ updated: data.updated ?? 0, failed: data.failed ?? 0 });
      setToast(`已更新 ${data.updated} 檔，失敗 ${data.failed} 檔`);
      router.refresh();
      window.setTimeout(() => setToast(null), 4000);
    } catch (e) {
      setToast(e instanceof Error ? e.message : "更新失敗");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full rounded-xl border bg-white p-4 sm:min-w-[280px]" style={{ borderColor: "var(--line)", boxShadow: "var(--shadow)" }}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-bold text-slate-500">股價狀態</div>
          <div className="mt-0.5 text-lg font-extrabold tabular-nums">
            {status.priced_count}/{status.total_count} 檔
          </div>
        </div>
        <button className="btn btn-primary" onClick={handleUpdate} disabled={loading}>
          {loading ? "更新中..." : "更新股價"}
        </button>
      </div>

      <div className="mt-3 grid gap-1.5 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-full bg-teal-700 shadow-[0_0_0_4px_#e7f4f2]" />
          <span>
            {status.last_updated_at
              ? `最後更新 ${formatDateTime(status.last_updated_at)}`
              : status.last_price_date
                ? `價格日期 ${formatIsoDate(status.last_price_date)}`
                : "尚未手動更新"}
          </span>
        </div>
        <div>來源：{status.source_label ?? "初始匯入 / 手動"}</div>
        {lastResult ? (
          <div>
            本次：成功 {lastResult.updated} · 失敗 {lastResult.failed}
          </div>
        ) : null}
      </div>

      {toast ? (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg bg-slate-900 px-4 py-3 text-white shadow-xl">
          <div className="font-bold">股價更新</div>
          <div className="mt-1 text-sm text-slate-300">{toast}</div>
        </div>
      ) : null}
    </div>
  );
}

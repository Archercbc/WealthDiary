"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Toast = { id: string; label: string };

const ToastContext = createContext<{ show: (toast: Toast) => void } | null>(null);

/** 記帳版面的復原提示。放在 layout，換頁重新抓資料時不會被拆掉。 */
export function LedgerToastProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [toast, setToast] = useState<Toast | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    // 至少 6 秒，避免重新整理後還沒看到就消失
    const timer = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function undo() {
    if (!toast) return;
    const id = toast.id;
    setToast(null);
    try {
      const res = await fetch(`/api/ledger/transactions/${id}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "復原失敗");
      router.refresh();
      window.dispatchEvent(new Event("ledger:changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "復原失敗");
    }
  }

  return (
    <ToastContext.Provider value={{ show: setToast }}>
      {children}
      {toast ? (
        <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-50 flex items-center gap-3 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-xl lg:bottom-5">
          <span>{toast.label}</span>
          <button type="button" className="min-h-11 font-bold text-teal-200" onClick={() => void undo()}>
            復原
          </button>
        </div>
      ) : null}
      {error ? (
        <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-50 rounded-lg bg-red-800 px-4 py-3 text-sm font-bold text-white lg:bottom-5">
          {error}
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useLedgerToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useLedgerToast 必須包在 LedgerToastProvider 裡");
  return ctx;
}

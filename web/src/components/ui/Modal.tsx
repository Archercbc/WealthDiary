"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";

type Props = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
};

/** 簡單 Modal：按 ESC / 點遮罩關閉 */
export function Modal({ open, title, onClose, children }: Props) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  // 必須 portal 到 body：頂部 header 有 backdrop-blur，會讓裡面的 fixed
  // 改以 header 當包含塊，彈窗就會貼在 64px 高的 nav 裡、噴出畫面。
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-center overflow-y-auto p-4">
      <button className="fixed inset-0 bg-black/40" aria-label="關閉" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative z-10 my-auto max-h-[min(90dvh,calc(100dvh-2rem))] w-full min-w-0 overflow-y-auto rounded-xl border bg-white p-5 shadow-xl sm:max-w-lg"
        style={{ borderColor: "var(--line)" }}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold">{title}</h2>
          <button className="btn min-h-9 px-3" type="button" onClick={onClose}>
            關閉
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

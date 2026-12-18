import { LedgerNav } from "@/components/ledger/LedgerNav";
import { LedgerToastProvider } from "@/components/ledger/LedgerToast";

export default function LedgerLayout({ children }: { children: React.ReactNode }) {
  return (
    // Provider 在版面層，頁面重新抓資料時復原提示還在
    <LedgerToastProvider>
      <div className="min-w-0 pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-0">
        <LedgerNav />
        {children}
      </div>
    </LedgerToastProvider>
  );
}

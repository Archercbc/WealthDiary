import { LedgerHome } from "@/components/ledger/LedgerHome";

export const metadata = { title: "記帳" };

/** 頁面本身不查資料庫，手機啟動時才能先離開圖示畫面。 */
export default function LedgerPage() {
  return <LedgerHome />;
}

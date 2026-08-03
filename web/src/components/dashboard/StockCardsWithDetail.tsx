"use client";

import { StockCards } from "@/components/dashboard/StockCards";
import { StockDetailModal } from "@/components/dashboard/StockDetailModal";
import { useState } from "react";
import type { Holding, PricePoint } from "@/services/holdings";

type Props = {
  holdings: Holding[];
  priceHistory: Record<string, PricePoint[]>;
};

/** Wrapper：把 StockCards + StockDetailModal 合在一起，共用 selectedId 狀態 */
export function StockCardsWithDetail({ holdings, priceHistory }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  return (
    <>
      <StockCards holdings={holdings} priceHistory={priceHistory} onSelectStock={setSelectedId} />
      <StockDetailModal
        holdings={holdings}
        priceHistory={priceHistory}
        selectedId={selectedId}
        onClose={() => setSelectedId(null)}
      />
    </>
  );
}

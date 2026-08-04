import { updateLatestPricesFromMarket } from "@/services/prices";
import { syncOhlcBatch } from "@/services/ohlc";
import { syncMonthlySnapshots } from "@/services/monthlySnapshots";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 每日自動更新（台北 16:10 ≈ UTC 08:10，週一到五）：
 * 1. TWSE/TPEx 盤後收盤價 → security_prices
 * 2. 上市當日 OHLC（來自同一筆 STOCK_DAY_ALL）→ security_ohlc
 * 3. 批次回填歷史日 K（每次 3 檔 × 6 個月）
 * 4. 月度快照自動統計（補 incomplete + 更新上月／當月）
 */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const prices = await updateLatestPricesFromMarket();
    const ohlc = await syncOhlcBatch({ limit: 3, months: 6 });
    const monthly = await syncMonthlySnapshots();

    return NextResponse.json(
      { prices, ohlc, monthly },
      { headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "自動更新失敗";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

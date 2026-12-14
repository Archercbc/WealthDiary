import { updateLatestPricesFromMarket } from "@/services/prices";
import { syncOhlcBatch } from "@/services/ohlc";
import { syncMonthlySnapshots } from "@/services/monthlySnapshots";
import { evaluateAlerts } from "@/services/alerts";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 每日自動更新（台北 14:00 ≈ UTC 06:00）：
 * 1. TWSE/TPEx 盤後收盤價 → security_prices
 * 2. 上市當日 OHLC（來自同一筆 STOCK_DAY_ALL）→ security_ohlc
 * 3. 批次回填歷史日 K（每次 3 檔 × 6 個月）
 * 4. 月度快照自動統計（補 incomplete + 更新上月／當月）
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "伺服器未設定 CRON_SECRET，請到 Vercel Environment Variables 新增" },
      { status: 500 }
    );
  }

  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${secret}`) {
    return NextResponse.json(
      { error: "Unauthorized：Authorization header 必須是 Bearer <CRON_SECRET>" },
      { status: 401 }
    );
  }

  try {
    const prices = await updateLatestPricesFromMarket();
    const ohlc = await syncOhlcBatch({ limit: 3, months: 6 });
    const monthly = await syncMonthlySnapshots();
    let alerts: { created: number; checked: number } | { error: string } = { created: 0, checked: 0 };
    try {
      alerts = await evaluateAlerts();
    } catch (e) {
      alerts = { error: e instanceof Error ? e.message : "提醒掃描失敗" };
    }

    return NextResponse.json(
      { prices, ohlc, monthly, alerts },
      { headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "自動更新失敗";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

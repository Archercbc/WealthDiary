import { updateLatestPricesFromMarket } from "@/services/prices";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Vercel Cron 呼叫的 GET endpoint（需搭配 CRON_SECRET 驗證） */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await updateLatestPricesFromMarket();
    return NextResponse.json(result, {
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "股價更新失敗";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

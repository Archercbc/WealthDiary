import { pushNoonMaCheck } from "@/services/noonLine";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 平日台北 12:00（UTC 04:00）推 LINE：
 * 當下成交價 < 昨日收盤算出的 MA5，就標成跌破。
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "伺服器未設定 CRON_SECRET" }, { status: 500 });
  }

  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await pushNoonMaCheck();
    return NextResponse.json({
      sent: result.sent,
      broken: result.rows.filter((r) => r.broken === true).map((r) => r.symbol),
      checked: result.rows.length,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "中午推播失敗";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

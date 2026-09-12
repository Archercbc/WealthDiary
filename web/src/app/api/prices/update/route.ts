import { updateLatestPricesFromMarket } from "@/services/prices";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    let securityId: string | undefined;
    try {
      const body = (await req.json()) as { security_id?: string };
      if (body?.security_id) securityId = String(body.security_id);
    } catch {
      // 無 body 時更新所有目前持股（頂部「更新股價」與 cron 的用法）
    }
    const result = await updateLatestPricesFromMarket(
      securityId ? { securityId } : undefined
    );
    return NextResponse.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "股價更新失敗";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

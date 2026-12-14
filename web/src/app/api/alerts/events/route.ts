import { NextResponse } from "next/server";
import { countUnreadAlerts, listAlertEvents, markAlertsRead } from "@/services/alerts";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const events = await listAlertEvents(80);
    const unread = await countUnreadAlerts();
    return NextResponse.json({ events, unread });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "讀取失敗" }, { status: 500 });
  }
}

export async function PATCH() {
  try {
    await markAlertsRead();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "更新失敗" }, { status: 400 });
  }
}

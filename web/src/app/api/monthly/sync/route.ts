import { NextResponse } from "next/server";
import { syncMonthlySnapshots, upsertMonthlySnapshot } from "@/services/monthlySnapshots";

export const dynamic = "force-dynamic";

/** 手動觸發月度快照同步（登入後可用） */
export async function POST(req: Request) {
  try {
    let month: string | undefined;
    try {
      const body = (await req.json()) as { month?: string };
      month = body.month;
    } catch {
      /* no body */
    }

    if (month) {
      const row = await upsertMonthlySnapshot(month);
      return NextResponse.json(
        { ok: true, snapshot: row },
        { headers: { "Content-Type": "application/json; charset=utf-8" } }
      );
    }

    const result = await syncMonthlySnapshots();
    return NextResponse.json(
      { ok: true, ...result },
      { headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "同步失敗" },
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  }
}

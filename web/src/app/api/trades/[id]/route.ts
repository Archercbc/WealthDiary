import { NextResponse } from "next/server";
import { updateTradeJournal, updateTradeReason } from "@/services/trades";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function jsonUtf8(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/**
 * 只允許改決策原因與日記，避免從前端誤改股數／價格。
 * 只送 reason 時不覆寫 note（已結清持股編輯賣出理由）。
 */
export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = await req.json();
    if (!("reason" in body) && !("note" in body)) throw new Error("請提供原因或日記");

    const reason =
      body.reason == null || String(body.reason).trim() === ""
        ? null
        : String(body.reason).trim();

    // 日記表單會一併送 note；已結清面板只送 reason，不能把日記清掉
    if ("note" in body) {
      const note =
        body.note == null || String(body.note).trim() === ""
          ? null
          : String(body.note).trim();
      const trade = await updateTradeJournal(id, {
        reason: reason ?? undefined,
        note: note ?? undefined,
      });
      return jsonUtf8({ ok: true, trade });
    }

    const trade = await updateTradeReason(id, reason);
    return jsonUtf8({ ok: true, trade });
  } catch (e) {
    return jsonUtf8({ error: e instanceof Error ? e.message : "更新失敗" }, 400);
  }
}

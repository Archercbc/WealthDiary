import { NextResponse } from "next/server";
import { updateTradeReason } from "@/services/trades";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function jsonUtf8(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/** 只允許改決策原因，避免從前端誤改股數／價格 */
export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = await req.json();
    if (!("reason" in body)) throw new Error("請提供原因");
    const reason =
      body.reason == null || String(body.reason).trim() === ""
        ? null
        : String(body.reason).trim();
    const trade = await updateTradeReason(id, reason);
    return jsonUtf8({ ok: true, trade });
  } catch (e) {
    return jsonUtf8({ error: e instanceof Error ? e.message : "更新失敗" }, 400);
  }
}

import { NextResponse } from "next/server";
import { updateTradeJournal } from "@/services/trades";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  const { id } = await params;
  try {
    const body = await req.json();
    const row = await updateTradeJournal(id, {
      reason: body.reason != null ? String(body.reason) : undefined,
      note: body.note != null ? String(body.note) : undefined,
    });
    return NextResponse.json({ ok: true, trade: row });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "更新失敗" },
      { status: 400 }
    );
  }
}

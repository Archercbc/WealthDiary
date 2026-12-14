import { NextResponse } from "next/server";
import { createTrade } from "@/services/trades";

export const dynamic = "force-dynamic";

function jsonUtf8(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const row = await createTrade({
      trade_date: String(body.trade_date),
      side: body.side === "sell" ? "sell" : "buy",
      account_id: String(body.account_id),
      security_id: String(body.security_id),
      quantity: Number(body.quantity),
      price: Number(body.price),
      manual_fee: body.manual_fee ? Number(body.manual_fee) : undefined,
      reason: body.reason ? String(body.reason) : undefined,
      note: body.note ? String(body.note) : undefined,
    });
    return jsonUtf8({ ok: true, trade: row });
  } catch (e) {
    return jsonUtf8({ error: e instanceof Error ? e.message : "新增失敗" }, 400);
  }
}

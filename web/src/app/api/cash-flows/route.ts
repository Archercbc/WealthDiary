import { NextResponse } from "next/server";
import { createCashFlow } from "@/services/cashFlows";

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
    const row = await createCashFlow({
      flow_date: String(body.flow_date),
      flow_type: body.flow_type,
      amount: Number(body.amount),
      from_account_id: body.from_account_id ? String(body.from_account_id) : undefined,
      to_account_id: body.to_account_id ? String(body.to_account_id) : undefined,
      note: body.note ? String(body.note) : undefined,
      for_shared_owner: body.for_shared_owner === true,
    });
    return jsonUtf8({ ok: true, cash_flow: row });
  } catch (e) {
    return jsonUtf8({ error: e instanceof Error ? e.message : "新增失敗" }, 400);
  }
}

import { NextResponse } from "next/server";
import { createAccount } from "@/services/accounts";

export const dynamic = "force-dynamic";

function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const row = await createAccount({
      name: String(body.name),
      institution: body.institution ? String(body.institution) : undefined,
      account_type: String(body.account_type),
      initial_cash: body.initial_cash ? Number(body.initial_cash) : 0,
      note: body.note ? String(body.note) : undefined,
    });
    return json({ ok: true, account: row });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "新增失敗" }, 400);
  }
}

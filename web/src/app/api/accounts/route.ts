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
      account_type: body.account_type ? String(body.account_type) : undefined,
      initial_cash: body.initial_cash ? Number(body.initial_cash) : 0,
      note: body.note ? String(body.note) : undefined,
      pay_kind: body.pay_kind ?? null,
      use_for_stock: body.use_for_stock,
      use_for_ledger: body.use_for_ledger,
      is_default_payment: body.is_default_payment,
      statement_day: body.statement_day,
      due_day: body.due_day,
    });
    return json({ ok: true, account: row });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "新增失敗" }, 400);
  }
}

import { NextResponse } from "next/server";
import { createDividend, listDividends, summarizeDividends } from "@/services/dividends";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const securityId = url.searchParams.get("security_id") || undefined;
  const yearRaw = Number(url.searchParams.get("year"));
  const year = Number.isFinite(yearRaw) && yearRaw > 0 ? yearRaw : undefined;
  try {
    const rows = await listDividends({ securityId, year });
    const summary = await summarizeDividends(year);
    return NextResponse.json({ dividends: rows, summary });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "讀取失敗" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const row = await createDividend({
      security_id: String(body.security_id),
      account_id: String(body.account_id),
      ex_date: body.ex_date ? String(body.ex_date) : undefined,
      pay_date: String(body.pay_date),
      shares: Number(body.shares),
      per_share: Number(body.per_share),
      amount: body.amount != null && body.amount !== "" ? Number(body.amount) : undefined,
      note: body.note ? String(body.note) : undefined,
    });
    return NextResponse.json({ ok: true, dividend: row });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "新增失敗" }, { status: 400 });
  }
}

import { getDb } from "@/lib/db";
import { formatIsoDate } from "@/lib/dates";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export async function GET(_req: Request, { params }: Params) {
  const { id } = await params;
  const sql = getDb();

  try {
    const flows = await sql<
      { id: string; flow_date: Date; flow_type: string; amount: string; title: string | null }[]
    >`
      select id, flow_date, flow_type, amount, title
      from cash_flows
      where from_account_id = ${id} or to_account_id = ${id}
      order by flow_date desc
      limit 20
    `;

    const trades = await sql<
      { id: string; trade_date: Date; side: string; symbol: string; quantity: string; cash_impact: string }[]
    >`
      select t.id, t.trade_date, t.side, s.symbol, t.quantity, ta.cash_impact
      from trades t
      join securities s on s.id = t.security_id
      join trade_amounts ta on ta.id = t.id
      where t.account_id = ${id}
      order by t.trade_date desc
      limit 20
    `;

    return json({
      flows: flows.map((f) => ({ ...f, flow_date: formatIsoDate(f.flow_date) })),
      trades: trades.map((t) => ({ ...t, trade_date: formatIsoDate(t.trade_date) })),
    });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "載入失敗" }, 500);
  }
}

import { getTradesForSecurity } from "@/services/holdings";
import { formatIsoDate } from "@/lib/dates";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { id } = await params;
  try {
    const trades = await getTradesForSecurity(id);
    return NextResponse.json(
      {
        trades: trades.map((t) => ({
          ...t,
          trade_date: formatIsoDate(t.trade_date),
        })),
      },
      { headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "載入失敗" },
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  }
}

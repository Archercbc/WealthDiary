import { NextResponse } from "next/server";
import { createTrade } from "@/services/trades";
import { getOrCreateSecurityBySymbol } from "@/services/securities";

export const dynamic = "force-dynamic";

function jsonUtf8(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/**
 * 賣出時前端只送已持有標的的 security_id；
 * 買入時可能是全新的標的，改送 symbol / name，由這裡建立或沿用主檔。
 */
async function resolveSecurityId(body: {
  security_id?: unknown;
  symbol?: unknown;
  name?: unknown;
  security_type?: unknown;
}): Promise<string> {
  if (body.security_id) return String(body.security_id);

  if (body.symbol) {
    const security = await getOrCreateSecurityBySymbol({
      symbol: String(body.symbol),
      name: body.name ? String(body.name) : undefined,
      security_type: body.security_type ? String(body.security_type) : undefined,
    });
    return security.id;
  }

  throw new Error("請選擇股票或輸入股票代號");
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const securityId = await resolveSecurityId(body);

    const row = await createTrade({
      trade_date: String(body.trade_date),
      side: body.side === "sell" ? "sell" : "buy",
      account_id: String(body.account_id),
      security_id: securityId,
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

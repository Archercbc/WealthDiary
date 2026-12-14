import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCandles, getTradeMarkers, backfillOhlc } from "@/services/ohlc";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

async function getSymbol(id: string): Promise<string | null> {
  const sql = getDb();
  const [row] = await sql<{ symbol: string }[]>`select symbol from securities where id = ${id}`;
  return row?.symbol ?? null;
}

/** 圖表資料：K 棒 + 均線 + 買賣標記。支援 months / limit。 */
export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const url = new URL(req.url);
  const monthsRaw = Number(url.searchParams.get("months"));
  const limitRaw = Number(url.searchParams.get("limit"));
  const months = Number.isFinite(monthsRaw) && monthsRaw > 0 ? monthsRaw : undefined;
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined;

  try {
    // 循序查詢，避免 pooler 對 Promise.all pipeline 卡住
    const candles = await getCandles(id, { months, limit });
    const markers = await getTradeMarkers(id);
    return NextResponse.json({ candles, markers }, { headers: JSON_HEADERS });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "載入失敗" },
      { status: 500, headers: JSON_HEADERS }
    );
  }
}

/** 從 TWSE / TPEx 回填歷史日 K */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;

  try {
    const symbol = await getSymbol(id);
    if (!symbol) {
      return NextResponse.json({ error: "找不到此標的" }, { status: 404, headers: JSON_HEADERS });
    }

    let months = 6;
    try {
      const body = (await req.json()) as { months?: number };
      if (typeof body.months === "number" && body.months > 0) months = Math.min(body.months, 24);
    } catch {
      // 無 body 時使用預設值
    }

    const result = await backfillOhlc(id, symbol, months);
    if (result.inserted === 0) {
      return NextResponse.json(
        { error: `${symbol} 在 TWSE / TPEx 皆查無日 K 資料` },
        { status: 502, headers: JSON_HEADERS }
      );
    }
    return NextResponse.json({ symbol, ...result }, { headers: JSON_HEADERS });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "回填失敗" },
      { status: 500, headers: JSON_HEADERS }
    );
  }
}

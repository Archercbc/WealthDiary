import { NextResponse } from "next/server";
import { getPriceStatus } from "@/services/prices";

export const dynamic = "force-dynamic";

/** 頂部 nav 的更新股價按鈕掛載時取狀態（單次查詢） */
export async function GET() {
  try {
    const status = await getPriceStatus();
    return NextResponse.json(
      { status },
      { headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "讀取股價狀態失敗" },
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  }
}

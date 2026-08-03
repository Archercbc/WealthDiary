import { updateLatestPricesFromMarket } from "@/services/prices";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  try {
    const result = await updateLatestPricesFromMarket();
    return NextResponse.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "股價更新失敗";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

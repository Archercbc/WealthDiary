import { NextResponse } from "next/server";
import { evaluateAlerts } from "@/services/alerts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  try {
    const result = await evaluateAlerts();
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "掃描失敗" }, { status: 500 });
  }
}

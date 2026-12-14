import { NextResponse } from "next/server";
import { estimateDividendShares } from "@/services/dividends";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const securityId = url.searchParams.get("security_id");
  const asOf = url.searchParams.get("as_of") ?? new Date().toISOString().slice(0, 10);
  if (!securityId) {
    return NextResponse.json({ error: "缺少 security_id" }, { status: 400 });
  }
  try {
    const shares = await estimateDividendShares(securityId, asOf);
    return NextResponse.json({ shares, as_of: asOf });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "估算失敗" }, { status: 500 });
  }
}

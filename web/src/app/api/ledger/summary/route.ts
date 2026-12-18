import { getLedgerSummary } from "@/services/ledger";
import { jsonUtf8, ledgerFail } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const month = new URL(req.url).searchParams.get("month") ?? undefined;
    const summary = await getLedgerSummary(month || undefined);
    return jsonUtf8(summary);
  } catch (e) {
    return ledgerFail(e, "讀取月摘要失敗");
  }
}

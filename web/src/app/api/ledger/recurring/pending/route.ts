import { listPendingRecurring } from "@/services/ledger";
import { jsonUtf8, ledgerFail } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const pending = await listPendingRecurring();
    return jsonUtf8({ pending });
  } catch (e) {
    return ledgerFail(e, "讀取待確認固定收支失敗");
  }
}

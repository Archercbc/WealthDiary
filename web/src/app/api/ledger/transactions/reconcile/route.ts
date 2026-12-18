import { setReconciled } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const count = await setReconciled(body.ids as string[], body.is_reconciled as boolean);
    return jsonUtf8({ ok: true, count });
  } catch (e) {
    return ledgerFail(e, "對帳更新失敗");
  }
}

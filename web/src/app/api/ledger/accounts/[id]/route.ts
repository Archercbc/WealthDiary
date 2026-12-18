import { updateLedgerAccount, type LedgerAccount } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = await readBody(req);
    const account = await updateLedgerAccount(id, body as Partial<Omit<LedgerAccount, "id">>);
    return jsonUtf8({ account });
  } catch (e) {
    return ledgerFail(e, "更新帳戶失敗");
  }
}

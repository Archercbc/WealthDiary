import { deleteLedgerTransaction, updateLedgerTransaction, type TransactionInput } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = await readBody(req);
    const transaction = await updateLedgerTransaction(id, body as Partial<TransactionInput> & { is_reconciled?: boolean });
    return jsonUtf8({ transaction });
  } catch (e) {
    return ledgerFail(e, "更新交易失敗");
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await deleteLedgerTransaction(id);
    return jsonUtf8({ ok: true });
  } catch (e) {
    return ledgerFail(e, "刪除交易失敗");
  }
}

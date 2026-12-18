import { deleteRecurringRule, updateRecurringRule, type RecurringRule } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = await readBody(req);
    const rule = await updateRecurringRule(id, body as Partial<Omit<RecurringRule, "id" | "account_name">>);
    return jsonUtf8({ rule });
  } catch (e) {
    return ledgerFail(e, "更新固定收支失敗");
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await deleteRecurringRule(id);
    return jsonUtf8({ ok: true });
  } catch (e) {
    return ledgerFail(e, "刪除固定收支失敗");
  }
}

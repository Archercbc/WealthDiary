import { deleteTemplate, updateTemplate, type LedgerTemplate } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = await readBody(req);
    const template = await updateTemplate(id, body as Partial<Omit<LedgerTemplate, "id">>);
    return jsonUtf8({ template });
  } catch (e) {
    return ledgerFail(e, "更新模板失敗");
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await deleteTemplate(id);
    return jsonUtf8({ ok: true });
  } catch (e) {
    return ledgerFail(e, "刪除模板失敗");
  }
}

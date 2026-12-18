import { reorderTemplates } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    await reorderTemplates(body.ids as string[]);
    return jsonUtf8({ ok: true });
  } catch (e) {
    return ledgerFail(e, "排序模板失敗");
  }
}

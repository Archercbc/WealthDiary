import { createTemplate, listTemplates, type LedgerTemplate } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const templates = await listTemplates();
    return jsonUtf8({ templates });
  } catch (e) {
    return ledgerFail(e, "讀取模板失敗");
  }
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const template = await createTemplate(body as Omit<LedgerTemplate, "id" | "use_count" | "sort_order"> & { sort_order?: number });
    return jsonUtf8({ template });
  } catch (e) {
    return ledgerFail(e, "新增模板失敗");
  }
}

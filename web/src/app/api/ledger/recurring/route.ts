import { createRecurringRule, listRecurringRules, type RecurringRule } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rules = await listRecurringRules();
    return jsonUtf8({ rules });
  } catch (e) {
    return ledgerFail(e, "讀取固定收支失敗");
  }
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const rule = await createRecurringRule(body as Omit<RecurringRule, "id" | "account_name" | "last_generated_period">);
    return jsonUtf8({ rule });
  } catch (e) {
    return ledgerFail(e, "新增固定收支失敗");
  }
}

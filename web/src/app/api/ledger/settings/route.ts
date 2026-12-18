import { getMonthlyBudget, setMonthlyBudget } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const monthly_budget = await getMonthlyBudget();
    return jsonUtf8({ monthly_budget });
  } catch (e) {
    return ledgerFail(e, "讀取預算失敗");
  }
}

export async function PUT(req: Request) {
  try {
    const body = await readBody(req);
    const monthly_budget = await setMonthlyBudget(body.monthly_budget as number);
    return jsonUtf8({ monthly_budget });
  } catch (e) {
    return ledgerFail(e, "更新預算失敗");
  }
}

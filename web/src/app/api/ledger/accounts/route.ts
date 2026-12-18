import { createLedgerAccount, listLedgerAccounts, type PayKind } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const accounts = await listLedgerAccounts();
    return jsonUtf8({ accounts });
  } catch (e) {
    return ledgerFail(e, "讀取帳戶失敗");
  }
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const account = await createLedgerAccount({
      name: String(body.name ?? ""),
      pay_kind: body.pay_kind as PayKind,
      is_default_payment: body.is_default_payment as boolean | undefined,
      statement_day: body.statement_day as number | null | undefined,
      due_day: body.due_day as number | null | undefined,
      use_for_stock: body.use_for_stock as boolean | undefined,
      use_for_ledger: body.use_for_ledger as boolean | undefined,
      initial_cash: body.initial_cash as number | undefined,
    });
    return jsonUtf8({ account });
  } catch (e) {
    return ledgerFail(e, "新增帳戶失敗");
  }
}

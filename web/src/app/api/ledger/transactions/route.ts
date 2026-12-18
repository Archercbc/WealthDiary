import { createLedgerTransaction, listLedgerTransactions, type LedgerDirection, type TransactionInput } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams;
    const reconciled = sp.get("reconciled");
    if (reconciled != null && reconciled !== "true" && reconciled !== "false") {
      return jsonUtf8({ error: "reconciled 須為 true 或 false" }, 400);
    }
    const limitRaw = sp.get("limit");
    const transactions = await listLedgerTransactions({
      month: sp.get("month") || undefined,
      account_id: sp.get("account_id") || undefined,
      category: sp.get("category") || undefined,
      tag: sp.get("tag") || undefined,
      q: sp.get("q") || undefined,
      direction: (sp.get("direction") as LedgerDirection | null) || undefined,
      reconciled: reconciled == null ? undefined : reconciled === "true",
      limit: limitRaw == null || limitRaw === "" ? undefined : Number(limitRaw),
    });
    return jsonUtf8({ transactions });
  } catch (e) {
    return ledgerFail(e, "讀取交易失敗");
  }
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const transaction = await createLedgerTransaction(body as unknown as TransactionInput);
    return jsonUtf8({ transaction });
  } catch (e) {
    return ledgerFail(e, "新增交易失敗");
  }
}

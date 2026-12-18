import { confirmRecurring } from "@/services/ledger";
import { jsonUtf8, ledgerFail, readBody } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = await readBody(req);
    const transaction = await confirmRecurring(
      id,
      String(body.period ?? ""),
      body.action as "post" | "skip",
      body.amount == null ? undefined : (body.amount as number)
    );
    return jsonUtf8({ transaction });
  } catch (e) {
    return ledgerFail(e, "確認固定收支失敗");
  }
}

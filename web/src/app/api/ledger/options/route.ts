import { getDefaultPaymentAccountId, listLedgerAccounts, listTemplates } from "@/services/ledger";
import { jsonUtf8, ledgerFail } from "@/app/api/ledger/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // 循序查詢：Supabase 交易模式 pooler 不支援 pipeline
    const accounts = await listLedgerAccounts({ ledgerOnly: true });
    const templates = await listTemplates();
    const default_account_id = await getDefaultPaymentAccountId();
    return jsonUtf8({ accounts, templates, default_account_id });
  } catch (e) {
    return ledgerFail(e, "讀取記帳選項失敗");
  }
}

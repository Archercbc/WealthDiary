import { NextResponse } from "next/server";
import { listAccounts } from "@/services/accounts";
import { listSecurities } from "@/services/securities";
import { listHoldings } from "@/services/holdings";

export const dynamic = "force-dynamic";

/**
 * 頂部 nav 的新增交易 / 新增資金流表單選項。
 * 刻意只在使用者真的打開 modal 時才呼叫，避免每次換頁都付這些查詢的代價。
 */
export async function GET() {
  try {
    // 循序執行，理由同 listHoldings：交易模式 pooler 不支援 pipeline
    const accounts = await listAccounts();
    const securities = await listSecurities();
    const holdings = await listHoldings();

    return NextResponse.json(
      {
        // 股票交易只列股票帳戶，生活錢包與信用卡不混進來
        accounts: accounts
          .filter((a) => a.use_for_stock)
          .map((a) => ({ id: a.id, name: a.name, shared_with: a.shared_with ?? null })),
        // 資金流可在股票帳戶與現金錢包之間轉入轉出；信用卡仍排除
        flow_accounts: accounts
          .filter((a) => a.pay_kind !== "credit_card" && (a.use_for_stock || a.pay_kind === "cash"))
          .map((a) => ({ id: a.id, name: a.name, shared_with: a.shared_with ?? null })),
        securities: securities.map((s) => ({
          id: s.id,
          symbol: s.symbol,
          name: s.name,
          security_type: s.security_type,
        })),
        // listHoldings 只回傳股數大於 0 的部位，正好就是可賣出的清單
        sellable: holdings.map((h) => ({
          security_id: h.security_id,
          symbol: h.symbol,
          name: h.name,
          quantity: h.quantity,
        })),
      },
      { headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "讀取選項失敗" },
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  }
}

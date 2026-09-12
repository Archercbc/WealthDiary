import { getDb } from "@/lib/db";

export type Trade = {
  id: string;
  title: string | null;
  // date 欄位由 driver 轉為 Date 物件，寫入時才用 ISO 字串
  trade_date: Date;
  side: "buy" | "sell";
  account_id: string;
  security_id: string;
  quantity: string;
  price: string;
  manual_fee: string | null;
  reason: string | null;
  note: string | null;
};

export type TradeWithMeta = Trade & {
  symbol: string;
  security_name: string | null;
  account_name: string;
  gross_amount: string;
  cash_impact: string;
};

export type CreateTradeInput = {
  trade_date: string;
  side: "buy" | "sell";
  account_id: string;
  security_id: string;
  quantity: number;
  price: number;
  manual_fee?: number;
  reason?: string;
  note?: string;
};

export async function listTrades(): Promise<TradeWithMeta[]> {
  const sql = getDb();
  return sql<TradeWithMeta[]>`
    select
      t.id, t.title, t.trade_date, t.side, t.account_id, t.security_id,
      t.quantity, t.price, t.manual_fee, t.reason, t.note,
      s.symbol, s.name as security_name,
      a.name as account_name,
      ta.gross_amount, ta.cash_impact
    from trades t
    join securities s on s.id = t.security_id
    join accounts a on a.id = t.account_id
    join trade_amounts ta on ta.id = t.id
    order by t.trade_date desc, t.created_at desc
  `;
}

export async function createTrade(input: CreateTradeInput): Promise<Trade> {
  const sql = getDb();
  const [row] = await sql<Trade[]>`
    insert into trades (
      trade_date, side, account_id, security_id,
      quantity, price, manual_fee, reason, note
    )
    values (
      ${input.trade_date},
      ${input.side},
      ${input.account_id},
      ${input.security_id},
      ${input.quantity},
      ${input.price},
      ${input.manual_fee ?? null},
      ${input.reason ?? null},
      ${input.note ?? null}
    )
    returning *
  `;
  return row;
}

/** 只改決策原因，不碰股數／價格（編輯已結清持股的賣出理由用） */
export async function updateTradeReason(id: string, reason: string | null): Promise<Trade> {
  const sql = getDb();
  const [row] = await sql<Trade[]>`
    update trades
    set reason = ${reason}, updated_at = now()
    where id = ${id}
    returning *
  `;
  if (!row) throw new Error("找不到這筆交易");
  return row;
}

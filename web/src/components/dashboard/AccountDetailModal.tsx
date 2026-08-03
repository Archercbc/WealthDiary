"use client";

import { useState, useEffect } from "react";
import { Modal } from "@/components/ui/Modal";
import { formatTwd } from "@/lib/money";
import { formatDate } from "@/lib/dates";

type Account = {
  id: string;
  name: string;
  institution: string | null;
  account_type: string;
  cash_balance: number;
};

type FlowItem = { id: string; flow_date: string; flow_type: string; amount: string; title: string | null };
type TradeItem = { id: string; trade_date: string; side: string; symbol: string; quantity: string; cash_impact: string };

type Props = {
  account: Account | null;
  onClose: () => void;
};

const flowLabels: Record<string, string> = { transfer: "轉帳", deposit: "入金", withdrawal: "提領" };

export function AccountDetailModal({ account, onClose }: Props) {
  const [flows, setFlows] = useState<FlowItem[]>([]);
  const [trades, setTrades] = useState<TradeItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!account) return;
    setLoading(true);
    fetch(`/api/accounts/${account.id}/detail`)
      .then((r) => r.json())
      .then((d) => {
        setFlows(d.flows ?? []);
        setTrades(d.trades ?? []);
      })
      .catch(() => {
        setFlows([]);
        setTrades([]);
      })
      .finally(() => setLoading(false));
  }, [account]);

  if (!account) return null;

  return (
    <Modal open={!!account} title={account.name} onClose={onClose}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <span className="text-xs text-slate-500">餘額</span>
            <div className={`text-lg font-extrabold tabular-nums ${account.cash_balance < 0 ? "negative" : ""}`}>
              {formatTwd(account.cash_balance)}
            </div>
          </div>
          <div>
            <span className="text-xs text-slate-500">金融機構</span>
            <div className="font-semibold">{account.institution ?? "—"}</div>
          </div>
          <div>
            <span className="text-xs text-slate-500">類別</span>
            <div>{account.account_type}</div>
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-slate-400">載入中...</p>
        ) : (
          <>
            <div>
              <div className="mb-1 text-xs font-bold text-slate-500">最近資金流</div>
              {flows.length === 0 ? (
                <p className="text-xs text-slate-400">無紀錄</p>
              ) : (
                <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto">
                  {flows.map((f) => (
                    <div key={f.id} className="flex justify-between gap-2 py-2 text-sm">
                      <div>
                        <div className="font-semibold">{flowLabels[f.flow_type] ?? f.flow_type}</div>
                        <div className="text-xs text-slate-500">{f.flow_date} {f.title ? `· ${f.title}` : ""}</div>
                      </div>
                      <div className="tabular-nums">{formatTwd(f.amount)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="mb-1 text-xs font-bold text-slate-500">最近交易</div>
              {trades.length === 0 ? (
                <p className="text-xs text-slate-400">無紀錄</p>
              ) : (
                <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto">
                  {trades.map((t) => (
                    <div key={t.id} className="flex justify-between gap-2 py-2 text-sm">
                      <div>
                        <div className="font-semibold">
                          {t.symbol} · {t.side === "buy" ? "買入" : "賣出"}
                        </div>
                        <div className="text-xs text-slate-500">{t.trade_date}</div>
                      </div>
                      <div className={`tabular-nums ${Number(t.cash_impact) >= 0 ? "positive" : "negative"}`}>
                        {formatTwd(t.cash_impact)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

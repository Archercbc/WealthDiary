import { listCashFlows } from "@/services/cashFlows";
import { CashFlowBoard } from "@/components/dashboard/CashFlowBoard";
import { formatIsoDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function CashFlowsPage() {
  let flows: Awaited<ReturnType<typeof listCashFlows>> = [];
  let error: string | null = null;
  try {
    flows = await listCashFlows();
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold">資金流紀錄</h1>
        <p className="mt-1 text-sm text-slate-500">入金、提領與轉帳依時間篩選與分類檢視</p>
      </div>
      {error ? (
        <p className="text-amber-700">{error}</p>
      ) : flows.length === 0 ? (
        <p className="text-slate-500">尚無資金流紀錄</p>
      ) : (
        <div className="panel">
          <CashFlowBoard
            flows={flows.map((f) => ({
              id: f.id,
              flow_date: formatIsoDate(f.flow_date),
              flow_type: f.flow_type,
              amount: f.amount,
              note: f.note,
              title: f.title,
              from_account_name: f.from_account_name ?? null,
              to_account_name: f.to_account_name ?? null,
              from_shared_with: f.from_shared_with ?? null,
              to_shared_with: f.to_shared_with ?? null,
              for_shared_owner: f.for_shared_owner === true,
            }))}
          />
        </div>
      )}
    </div>
  );
}

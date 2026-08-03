import { listCashFlows } from "@/services/cashFlows";
import { formatTwd } from "@/lib/money";
import { formatDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

const flowLabels: Record<string, string> = {
  transfer: "轉帳",
  deposit: "入金",
  withdrawal: "提領",
};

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
      <h1 className="text-2xl font-extrabold">資金流紀錄</h1>
      {error ? (
        <p className="text-amber-700">{error}</p>
      ) : flows.length === 0 ? (
        <p className="text-slate-500">尚無資金流紀錄</p>
      ) : (
        <>
          {/* 桌面表格 */}
          <div className="hidden overflow-x-auto rounded-lg border bg-white md:block">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left">
                <tr>
                  <th className="px-4 py-2">日期</th>
                  <th className="px-4 py-2">類型</th>
                  <th className="px-4 py-2">金額</th>
                  <th className="px-4 py-2">備註</th>
                </tr>
              </thead>
              <tbody>
                {flows.map((f) => (
                  <tr key={f.id} className="border-t">
                    <td className="px-4 py-2">{formatDate(f.flow_date)}</td>
                    <td className="px-4 py-2">{flowLabels[f.flow_type] ?? f.flow_type}</td>
                    <td className="px-4 py-2 tabular-nums">{formatTwd(f.amount)}</td>
                    <td className="px-4 py-2">{f.note ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 手機卡片 */}
          <div className="grid gap-2.5 md:hidden">
            {flows.map((f) => (
              <div key={f.id} className="rounded-xl border bg-white p-4" style={{ borderColor: "var(--line)" }}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-extrabold">{flowLabels[f.flow_type] ?? f.flow_type}</div>
                    <div className="mt-0.5 text-xs text-slate-500">{formatDate(f.flow_date)} {f.note ? `· ${f.note}` : ""}</div>
                  </div>
                  <div className="text-sm font-bold tabular-nums">{formatTwd(f.amount)}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

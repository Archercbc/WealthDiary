import { listSecurities } from "@/services/securities";

export const dynamic = "force-dynamic";

export default async function SecuritiesPage() {
  let rows: Awaited<ReturnType<typeof listSecurities>> = [];
  let error: string | null = null;
  try {
    rows = await listSecurities();
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold">股票主檔</h1>
      {error ? (
        <p className="text-amber-700">{error}</p>
      ) : rows.length === 0 ? (
        <p className="text-slate-500">尚無標的</p>
      ) : (
        <>
          {/* 桌面表格 */}
          <div className="hidden overflow-x-auto rounded-lg border bg-white md:block">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left">
                <tr>
                  <th className="px-4 py-2">代號</th>
                  <th className="px-4 py-2">名稱</th>
                  <th className="px-4 py-2">類型</th>
                  <th className="px-4 py-2">產業</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className="border-t">
                    <td className="px-4 py-2 font-medium">{s.symbol}</td>
                    <td className="px-4 py-2">{s.name ?? "—"}</td>
                    <td className="px-4 py-2">{s.security_type}</td>
                    <td className="px-4 py-2">{s.industry ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 手機卡片 */}
          <div className="grid gap-2.5 md:hidden">
            {rows.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-xl border bg-white p-4" style={{ borderColor: "var(--line)" }}>
                <div>
                  <div className="font-extrabold">{s.symbol}</div>
                  <div className="text-xs text-slate-500">{s.name ?? "—"}</div>
                </div>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{s.security_type}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

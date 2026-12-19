import { listAlertRules, listAlertEvents } from "@/services/alerts";
import { listSecurities } from "@/services/securities";
import { AlertManager } from "@/components/alerts/AlertManager";

export const dynamic = "force-dynamic";

export default async function AlertsPage() {
  let error: string | null = null;
  let rules: Awaited<ReturnType<typeof listAlertRules>> = [];
  let events: Awaited<ReturnType<typeof listAlertEvents>> = [];
  let securities: { id: string; label: string }[] = [];

  try {
    rules = await listAlertRules();
    events = await listAlertEvents(80);
    securities = (await listSecurities()).map((s) => ({
      id: s.id,
      label: `${s.symbol}${s.name ? ` ${s.name}` : ""}`,
    }));
  } catch (e) {
    error = e instanceof Error ? e.message : "讀取失敗";
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="sr-only text-2xl font-extrabold lg:not-sr-only">提醒</h1>
        <p className="mt-1 text-sm text-slate-500">
          收盤 Cron 後自動掃描；均線比的是收盤價相對前一日 MA。通知目前僅站內。
        </p>
      </div>
      {error ? <p className="text-amber-700">{error}</p> : (
        <AlertManager rules={rules} events={events} securities={securities} />
      )}
    </div>
  );
}

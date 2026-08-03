import type { ReconciliationAlert } from "@/services/dashboard";

export function AlertsPanel({ alerts }: { alerts: ReconciliationAlert[] }) {
  if (alerts.length === 0) {
    return (
      <div className="p-4 text-sm text-slate-500">目前沒有需要處理的警示。</div>
    );
  }

  return (
    <div className="grid gap-2.5 p-3">
      {alerts.map((a) => (
        <div
          key={a.title}
          className={`risk ${a.level === "danger" ? "risk-danger" : a.level === "warn" ? "risk-warn" : ""}`}
        >
          <div className="font-extrabold">{a.title}</div>
          <div className="mt-1 text-xs leading-relaxed text-slate-600">{a.text}</div>
        </div>
      ))}
    </div>
  );
}

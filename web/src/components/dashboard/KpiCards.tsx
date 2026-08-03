import { formatTwd, formatNumber } from "@/lib/money";

type Props = {
  label: string;
  value: string;
  sub?: string;
};

export function KpiCard({ label, value, sub }: Props) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {sub ? <p className="mt-1 text-xs text-slate-400">{sub}</p> : null}
    </div>
  );
}

export function KpiGrid({
  items,
}: {
  items: { label: string; value: number; format?: "twd" | "number" | "percent"; sub?: string }[];
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => (
        <KpiCard
          key={item.label}
          label={item.label}
          value={
            item.format === "percent"
              ? `${formatNumber(item.value * 100, 2)}%`
              : item.format === "number"
                ? formatNumber(item.value, 0)
                : formatTwd(item.value)
          }
          sub={item.sub}
        />
      ))}
    </div>
  );
}

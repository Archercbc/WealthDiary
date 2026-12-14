import { formatTwd } from "@/lib/money";

type Props = {
  totalAssets: number;
  cashRatio: number;
  equityRatio: number;
  trendLabel: string;
  trendUp: boolean | null;
};

/**
 * 決策中心頁首。新增交易 / 新增資金流 / 更新股價 已移到頂部 nav，
 * 這裡只留總資產與配置摘要，所以不需要是 client component。
 */
export function DashboardToolbar({
  totalAssets,
  cashRatio,
  equityRatio,
  trendLabel,
  trendUp,
}: Props) {
  return (
    <section>
      <div className="text-sm font-extrabold text-teal-700">今日決策中心</div>
      <h1 className="mt-1 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">
        {formatTwd(totalAssets)}
      </h1>
      {/* 未實現損益改由下方績效卡呈現，這行只留配置比例 */}
      <p className="mt-2 text-sm text-slate-500">
        現金 {(cashRatio * 100).toFixed(1)}% · 股票 {(equityRatio * 100).toFixed(1)}%
      </p>
      <p
        className={`mt-1 text-sm font-semibold ${
          trendUp === null ? "text-slate-500" : trendUp ? "positive" : "negative"
        }`}
      >
        {trendLabel}
      </p>
    </section>
  );
}

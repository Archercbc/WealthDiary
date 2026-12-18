import { SkeletonBar, SkeletonListPanel, SkeletonPanel } from "@/components/ui/Skeleton";

/** 記帳頁載入：只畫一份，順序跟手機由上到下相同。 */
export default function LedgerLoading() {
  return (
    <div className="min-w-0 space-y-3 lg:space-y-5">
      <SkeletonBar className="h-7 w-28" />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:grid-rows-[auto_auto_auto_1fr] lg:gap-5">
        <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
          <SkeletonBar className="h-36 w-full rounded-lg lg:h-64" />
        </div>
        <div className="lg:col-start-1 lg:row-start-1 lg:self-start">
          <SkeletonPanel bodyClassName="h-28" />
        </div>
        <div className="lg:col-start-1 lg:row-span-4 lg:row-start-2 lg:self-start">
          <SkeletonListPanel rows={4} />
        </div>
      </div>
    </div>
  );
}

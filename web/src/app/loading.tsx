import {
  SkeletonBar,
  SkeletonCard,
  SkeletonListPanel,
  SkeletonPanel,
} from "@/components/ui/Skeleton";

/**
 * 根層 loading 邊界，同時作為未自訂 loading 的子路由後備。
 * 刻意用「頁首 + 摘要卡 + 面板」的通用結構，切到任何頁都不會差太多。
 */
export default function Loading() {
  return (
    <div className="space-y-5">
      <div>
        <SkeletonBar className="h-4 w-24" />
        <SkeletonBar className="mt-2 h-10 w-56" />
        <SkeletonBar className="mt-2 h-4 w-48" />
        <div className="mt-4 flex gap-2">
          <SkeletonBar className="h-10 w-24" />
          <SkeletonBar className="h-10 w-28" />
          <SkeletonBar className="h-9 w-36" />
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(260px,0.85fr)]">
        <SkeletonPanel bodyClassName="h-64" />
        <SkeletonPanel bodyClassName="h-64" />
      </div>

      <SkeletonListPanel rows={4} />
    </div>
  );
}

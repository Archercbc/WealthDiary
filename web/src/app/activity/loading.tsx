import { SkeletonBar, SkeletonListPanel, SkeletonPageHead } from "@/components/ui/Skeleton";

/** 歷史紀錄是純列表頁，骨架對齊「頁首 + 分頁鈕 + 列表」 */
export default function Loading() {
  return (
    <div className="space-y-5">
      <SkeletonPageHead />
      <div className="flex flex-wrap gap-2">
        <SkeletonBar className="h-9 w-24" />
        <SkeletonBar className="h-9 w-28" />
        <SkeletonBar className="h-9 w-20" />
        <SkeletonBar className="h-9 w-24" />
      </div>
      <SkeletonListPanel rows={8} />
    </div>
  );
}

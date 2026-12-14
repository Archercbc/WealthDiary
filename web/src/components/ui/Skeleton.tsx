/**
 * 骨架屏基本元件，供各路由的 loading.tsx 使用。
 *
 * 沒有 loading.tsx 時，App Router 的 server component 頁面在資料查完前
 * 不會換頁，點連結後畫面會停在舊頁；加上 Suspense 邊界後會立刻切換。
 */

export function SkeletonBar({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-slate-200/80 ${className}`} />;
}

/** 標題 + 副標的頁首骨架 */
export function SkeletonPageHead() {
  return (
    <div>
      <SkeletonBar className="h-7 w-40" />
      <SkeletonBar className="mt-2 h-4 w-64" />
    </div>
  );
}

/** 一張 metric / 摘要小卡 */
export function SkeletonCard() {
  return (
    <div className="rounded-xl border bg-white px-4 py-3" style={{ borderColor: "var(--line)" }}>
      <SkeletonBar className="h-3 w-20" />
      <SkeletonBar className="mt-2 h-6 w-28" />
      <SkeletonBar className="mt-2 h-3 w-24" />
    </div>
  );
}

/** 帶標題列的面板，內容區高度可調 */
export function SkeletonPanel({ bodyClassName = "h-56" }: { bodyClassName?: string }) {
  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <SkeletonBar className="h-4 w-28" />
          <SkeletonBar className="mt-1.5 h-3 w-40" />
        </div>
      </div>
      <div className={`p-4 ${bodyClassName}`}>
        <SkeletonBar className="h-full w-full" />
      </div>
    </div>
  );
}

/** 條列式面板：標題列 + 數列等寬列 */
export function SkeletonListPanel({ rows = 5 }: { rows?: number }) {
  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <SkeletonBar className="h-4 w-28" />
          <SkeletonBar className="mt-1.5 h-3 w-32" />
        </div>
      </div>
      <div className="divide-y divide-slate-100">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <SkeletonBar className="h-4 w-24" />
              <SkeletonBar className="mt-1.5 h-3 w-40" />
            </div>
            <SkeletonBar className="h-4 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

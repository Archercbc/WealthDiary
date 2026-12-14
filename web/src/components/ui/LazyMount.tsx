"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** 捲入可視範圍（含預載 margin）才掛載 children，用於非首屏圖表 */
export function LazyMount({
  children,
  minHeight = 320,
  rootMargin = "240px",
}: {
  children: ReactNode;
  minHeight?: number;
  rootMargin?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShow(true);
          io.disconnect();
        }
      },
      { rootMargin }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [rootMargin]);

  return (
    <div ref={ref} style={show ? undefined : { minHeight }}>
      {show ? children : <div className="rounded-xl bg-slate-50" style={{ height: minHeight }} />}
    </div>
  );
}

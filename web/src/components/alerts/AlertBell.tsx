"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export function AlertBell() {
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    fetch("/api/alerts/events")
      .then((r) => r.json())
      .then((d) => setUnread(Number(d.unread ?? 0)))
      .catch(() => setUnread(0));
  }, []);

  return (
    <Link href="/alerts" className="relative btn min-h-11 px-3 text-sm lg:min-h-9" aria-label="提醒">
      提醒
      {unread > 0 ? (
        <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-700 px-1 text-[10px] font-bold text-white">
          {unread > 9 ? "9+" : unread}
        </span>
      ) : null}
    </Link>
  );
}

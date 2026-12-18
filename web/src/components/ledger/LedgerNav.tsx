"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const tabs = [
  { href: "/ledger", label: "記帳" },
  { href: "/ledger/history", label: "明細" },
  { href: "/ledger/recurring", label: "固定扣款" },
  { href: "/ledger/settings", label: "設定" },
];

function isActive(pathname: string, href: string) {
  // 記帳首頁不能用 startsWith，否則明細／設定也會一起亮
  if (href === "/ledger") return pathname === "/ledger";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function Icon({ href }: { href: string }) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "h-5 w-5",
    "aria-hidden": true,
  };
  if (href === "/ledger") {
    return (
      <svg {...common}>
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
      </svg>
    );
  }
  if (href === "/ledger/history") {
    return (
      <svg {...common}>
        <path d="M8 6h13" />
        <path d="M8 12h13" />
        <path d="M8 18h13" />
        <path d="M3 6h.01" />
        <path d="M3 12h.01" />
        <path d="M3 18h.01" />
      </svg>
    );
  }
  if (href === "/ledger/recurring") {
    return (
      <svg {...common}>
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4" />
        <path d="M8 2v4" />
        <path d="M3 10h18" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.9 4.9 1.4 1.4" />
      <path d="m17.7 17.7 1.4 1.4" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m4.9 19.1 1.4-1.4" />
      <path d="m17.7 6.3 1.4-1.4" />
    </svg>
  );
}

/** 記帳區內的分頁：桌面上方分段、手機底部固定 */
export function LedgerNav() {
  const pathname = usePathname();

  return (
    <>
      <nav aria-label="記帳分頁" className="mb-5 hidden lg:block">
        <div className="inline-flex rounded-lg border bg-white p-1" style={{ borderColor: "var(--line)" }}>
          {tabs.map((tab) => {
            const active = isActive(pathname, tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-11 items-center rounded-md px-4 text-sm font-bold ${
                  active ? "bg-teal-700 text-white" : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>
      </nav>

      <nav
        aria-label="記帳分頁"
        className="fixed inset-x-0 bottom-0 z-30 border-t bg-white/95 backdrop-blur lg:hidden"
        style={{
          borderColor: "var(--line)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        <div className="grid grid-cols-4">
          {tabs.map((tab) => {
            const active = isActive(pathname, tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
                  active ? "text-teal-800" : "text-slate-500"
                }`}
              >
                <Icon href={tab.href} />
                {tab.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}

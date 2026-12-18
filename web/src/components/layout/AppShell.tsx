"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { signOut } from "next-auth/react";
import { AlertBell } from "@/components/alerts/AlertBell";
import { TopBarActions } from "@/components/layout/TopBarActions";

const navLinks = [
  { href: "/", label: "總覽" },
  { href: "/portfolio", label: "投資組合" },
  { href: "/performance", label: "績效" },
  { href: "/cash", label: "現金帳戶" },
  { href: "/ledger", label: "生活記帳" },
  { href: "/activity", label: "歷史紀錄" },
];

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <div className="mt-2">
      {navLinks.map((link) => {
        const active = isActive(pathname, link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            onClick={onNavigate}
            className={`mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-sm ${
              active ? "bg-slate-100 font-semibold text-slate-900" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            <i className={`h-2 w-2 rounded-full ${active ? "bg-teal-700" : "bg-slate-300"}`} />
            {link.label}
          </Link>
        );
      })}
    </div>
  );
}

function LogoutButton() {
  return (
    <button
      type="button"
      onClick={() => signOut({ callbackUrl: "/login" })}
      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-500 hover:bg-slate-50 hover:text-slate-700"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5">
        <path fillRule="evenodd" d="M3 4.25A2.25 2.25 0 0 1 5.25 2h5.5A2.25 2.25 0 0 1 13 4.25v2a.75.75 0 0 1-1.5 0v-2a.75.75 0 0 0-.75-.75h-5.5a.75.75 0 0 0-.75.75v11.5c0 .414.336.75.75.75h5.5a.75.75 0 0 0 .75-.75v-2a.75.75 0 0 1 1.5 0v2A2.25 2.25 0 0 1 10.75 18h-5.5A2.25 2.25 0 0 1 3 15.75V4.25Z" clipRule="evenodd" />
        <path fillRule="evenodd" d="M19 10a.75.75 0 0 0-.75-.75H8.704l1.048-.943a.75.75 0 1 0-1.004-1.114l-2.5 2.25a.75.75 0 0 0 0 1.114l2.5 2.25a.75.75 0 1 0 1.004-1.114l-1.048-.943h9.546A.75.75 0 0 0 19 10Z" clipRule="evenodd" />
      </svg>
      登出
    </button>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // 登入頁不顯示 AppShell
  if (pathname === "/login") {
    return <>{children}</>;
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[248px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-screen border-r bg-white px-4 py-5 lg:flex lg:flex-col" style={{ borderColor: "var(--line)" }}>
        <div className="mb-7 flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-gradient-to-br from-teal-700 to-teal-900 text-sm font-black text-white shadow-md">A</div>
          <div>
            <div className="font-extrabold leading-tight">Archer 的資產日記</div>
            <div className="text-xs text-slate-500">Archer&apos;s Wealth Diary</div>
          </div>
        </div>
        <NavLinks />
        <div className="mt-auto border-t border-slate-100 pt-3">
          <LogoutButton />
        </div>
      </aside>

      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button className="absolute inset-0 bg-black/40" aria-label="關閉選單" onClick={() => setOpen(false)} />
          <aside className="relative z-10 flex h-full w-[min(280px,85vw)] flex-col border-r bg-white px-4 py-5 shadow-xl" style={{ borderColor: "var(--line)" }}>
            <div className="mb-5 flex items-center justify-between">
              <div className="font-extrabold">選單</div>
              <button className="btn min-h-9 px-3" onClick={() => setOpen(false)}>
                關閉
              </button>
            </div>
            <NavLinks onNavigate={() => setOpen(false)} />
            <div className="mt-auto border-t border-slate-100 pt-3">
              <LogoutButton />
            </div>
          </aside>
        </div>
      ) : null}

      <div className="min-w-0">
        <header
          className="sticky top-0 z-20 flex h-16 items-center justify-between border-b bg-white/90 px-4 backdrop-blur lg:px-8"
          style={{ borderColor: "var(--line)" }}
        >
          <div className="flex items-center gap-3">
            <button className="btn min-h-9 px-2 lg:hidden" onClick={() => setOpen(true)} aria-label="開啟選單">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            <span className="hidden font-extrabold sm:inline lg:hidden">Archer&apos;s WD</span>
          </div>
          <div className="flex items-center gap-2">
            <AlertBell />
            {/* 全站最常用的三個動作固定在頂部，不再散落在各頁面內容區 */}
            <TopBarActions />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}

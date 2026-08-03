"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

// 一級入口只保留 4 個；舊頁面仍可直接造訪，但不進側欄
const navLinks = [
  { href: "/", label: "總覽" },
  { href: "/portfolio", label: "投資組合" },
  { href: "/cash", label: "現金帳戶" },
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

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="grid min-h-screen lg:grid-cols-[248px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-screen border-r bg-white px-4 py-5 lg:block" style={{ borderColor: "var(--line)" }}>
        <div className="mb-7 flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-slate-800 text-sm font-extrabold text-white">W</div>
          <div>
            <div className="font-extrabold leading-tight">股票日記</div>
            <div className="text-xs text-slate-500">Wealth Diary</div>
          </div>
        </div>
        <NavLinks />
      </aside>

      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button className="absolute inset-0 bg-black/40" aria-label="關閉選單" onClick={() => setOpen(false)} />
          <aside className="relative z-10 h-full w-[min(280px,85vw)] border-r bg-white px-4 py-5 shadow-xl" style={{ borderColor: "var(--line)" }}>
            <div className="mb-5 flex items-center justify-between">
              <div className="font-extrabold">選單</div>
              <button className="btn min-h-9 px-3" onClick={() => setOpen(false)}>
                關閉
              </button>
            </div>
            <NavLinks onNavigate={() => setOpen(false)} />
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
            <span className="font-extrabold lg:hidden">股票日記</span>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}

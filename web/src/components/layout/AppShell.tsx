"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { signOut } from "next-auth/react";
import { AlertBell } from "@/components/alerts/AlertBell";
import { LedgerToastProvider } from "@/components/ledger/LedgerToast";
import { QuickActionsProvider, useQuickActions } from "@/components/layout/QuickActions";
import { TopBarActions } from "@/components/layout/TopBarActions";

const navGroups = [
  {
    label: "投資",
    links: [
      { href: "/", label: "總覽" },
      { href: "/portfolio", label: "投資組合" },
      { href: "/performance", label: "績效" },
      { href: "/activity", label: "歷史紀錄" },
    ],
  },
  {
    label: "資金",
    links: [{ href: "/cash", label: "現金帳戶" }],
  },
  {
    label: "生活",
    links: [
      { href: "/ledger", label: "記帳" },
      { href: "/ledger/history", label: "明細與對帳" },
      { href: "/ledger/recurring", label: "固定扣款" },
      { href: "/ledger/settings", label: "預算與模板" },
    ],
  },
];

function isActive(pathname: string, href: string) {
  if (href === "/" || href === "/ledger") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function pageTitle(pathname: string) {
  if (pathname === "/") return "總覽";
  if (pathname.startsWith("/portfolio")) return "投資組合";
  if (pathname.startsWith("/performance")) return "績效";
  if (pathname.startsWith("/activity")) return "歷史紀錄";
  if (pathname.startsWith("/cash")) return "現金帳戶";
  if (pathname.startsWith("/alerts")) return "提醒";
  if (pathname === "/ledger") return "記帳";
  if (pathname.startsWith("/ledger/history")) return "明細與對帳";
  if (pathname.startsWith("/ledger/recurring")) return "固定扣款";
  if (pathname.startsWith("/ledger/settings")) return "預算與模板";
  if (pathname.startsWith("/ledger")) return "記帳";
  return "資產日記";
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <div className="mt-2 grid gap-4">
      {navGroups.map((group) => (
        <div key={group.label}>
          <div className="px-2.5 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">{group.label}</div>
          {group.links.map((link) => {
            const active = isActive(pathname, link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={onNavigate}
                className={`mb-0.5 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-sm ${
                  active ? "bg-slate-100 font-semibold text-slate-900" : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <i className={`h-2 w-2 rounded-full ${active ? "bg-teal-700" : "bg-slate-300"}`} />
                {link.label}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function LogoutButton() {
  return (
    <button
      type="button"
      onClick={() => signOut({ callbackUrl: "/login" })}
      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-500 hover:bg-slate-50 hover:text-slate-700"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5">
        <path fillRule="evenodd" d="M3 4.25A2.25 2.25 0 0 1 5.25 2h5.5A2.25 2.25 0 0 1 13 4.25v2a.75.75 0 0 1-1.5 0v-2a.75.75 0 0 0-.75-.75h-5.5a.75.75 0 0 0-.75.75v11.5c0 .414.336.75.75.75h5.5a.75.75 0 0 0 .75-.75v-2a.75.75 0 0 1 1.5 0v2A2.25 2.25 0 0 1 10.75 18h-5.5A2.25 2.25 0 0 1 3 15.75V4.25Z" clipRule="evenodd" />
        <path fillRule="evenodd" d="M19 10a.75.75 0 0 0-.75-.75H8.704l1.048-.943a.75.75 0 1 0-1.004-1.114l-2.5 2.25a.75.75 0 0 0 0 1.114l2.5 2.25a.75.75 0 1 0 1.004-1.114l-1.048-.943h9.546A.75.75 0 0 0 19 10Z" clipRule="evenodd" />
      </svg>
      登出
    </button>
  );
}

function MobileBottomNav({
  onMore,
  onPlus,
}: {
  onMore: () => void;
  onPlus: () => void;
}) {
  const pathname = usePathname();
  const investActive =
    pathname === "/portfolio" ||
    pathname.startsWith("/portfolio/") ||
    pathname === "/performance" ||
    pathname.startsWith("/performance/") ||
    pathname === "/activity" ||
    pathname.startsWith("/activity/");
  const ledgerActive = pathname === "/ledger" || pathname.startsWith("/ledger/");

  const itemClass = (active: boolean) =>
    `flex min-h-11 flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
      active ? "text-teal-800" : "text-slate-500"
    }`;

  return (
    <nav
      aria-label="主要導覽"
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-white/95 backdrop-blur lg:hidden"
      style={{ borderColor: "var(--line)", paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="grid h-14 grid-cols-5 items-end">
        <Link href="/" aria-current={pathname === "/" ? "page" : undefined} className={itemClass(pathname === "/")}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z" />
          </svg>
          總覽
        </Link>
        <Link href="/portfolio" aria-current={investActive ? "page" : undefined} className={itemClass(investActive)}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M4 19V9" />
            <path d="M10 19V5" />
            <path d="M16 19v-7" />
            <path d="M22 19H2" />
          </svg>
          投資
        </Link>
        <div className="relative flex h-14 items-start justify-center">
          <button
            type="button"
            onClick={onPlus}
            aria-label="新增"
            className="absolute -top-5 grid h-14 w-14 place-items-center rounded-full bg-teal-700 text-3xl font-light leading-none text-white shadow-lg"
          >
            ＋
          </button>
        </div>
        <Link href="/ledger" aria-current={ledgerActive ? "page" : undefined} className={itemClass(ledgerActive)}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
          </svg>
          記帳
        </Link>
        <button type="button" onClick={onMore} className={itemClass(false)} aria-label="更多">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <circle cx="5" cy="12" r="1.5" fill="currentColor" />
            <circle cx="12" cy="12" r="1.5" fill="currentColor" />
            <circle cx="19" cy="12" r="1.5" fill="currentColor" />
          </svg>
          更多
        </button>
      </div>
    </nav>
  );
}

function ActionSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { openLedger, openTrade, openFlow } = useQuickActions();
  if (!open) return null;

  function pick(action: () => void) {
    onClose();
    action();
  }

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <button className="absolute inset-0 bg-black/40" aria-label="關閉" onClick={onClose} />
      <div
        className="absolute inset-x-0 bottom-0 rounded-t-lg border-t bg-white px-4 pt-3 shadow-xl"
        style={{ borderColor: "var(--line)", paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200" />
        <div className="grid gap-2">
          <button type="button" className="btn btn-primary min-h-14 w-full justify-start px-4 text-base" onClick={() => pick(openLedger)}>
            記一筆（生活）
          </button>
          <button type="button" className="btn min-h-14 w-full justify-start px-4 text-base" onClick={() => pick(openTrade)}>
            新增交易（股票）
          </button>
          <button type="button" className="btn min-h-14 w-full justify-start px-4 text-base" onClick={() => pick(openFlow)}>
            新增資金流
          </button>
        </div>
      </div>
    </div>
  );
}

function ShellBody({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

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

      {menuOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button className="absolute inset-0 bg-black/40" aria-label="關閉選單" onClick={() => setMenuOpen(false)} />
          <aside className="relative z-10 flex h-full w-[min(280px,85vw)] flex-col overflow-y-auto border-r bg-white px-4 py-5 shadow-xl" style={{ borderColor: "var(--line)" }}>
            <div className="mb-5 flex items-center justify-between">
              <div className="font-extrabold">選單</div>
              <button className="btn min-h-11 px-3" onClick={() => setMenuOpen(false)}>
                關閉
              </button>
            </div>
            <NavLinks onNavigate={() => setMenuOpen(false)} />
            <div className="mt-auto border-t border-slate-100 pt-3">
              <LogoutButton />
            </div>
          </aside>
        </div>
      ) : null}

      <div className="min-w-0">
        <header
          className="sticky top-0 z-20 flex h-16 items-center justify-between gap-2 border-b bg-white/90 px-4 backdrop-blur lg:px-8"
          style={{ borderColor: "var(--line)" }}
        >
          <div className="min-w-0 truncate font-extrabold lg:hidden">{pageTitle(pathname)}</div>
          <div className="hidden lg:block" />
          <div className="flex shrink-0 items-center gap-2">
            <AlertBell />
            <TopBarActions />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl px-4 py-4 pb-[calc(5.75rem+env(safe-area-inset-bottom))] lg:px-8 lg:py-8 lg:pb-8">
          {children}
        </main>
      </div>

      <MobileBottomNav onMore={() => setMenuOpen(true)} onPlus={() => setSheetOpen(true)} />
      <ActionSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  if (pathname === "/login") {
    return <>{children}</>;
  }

  return (
    <LedgerToastProvider>
      <QuickActionsProvider>
        <ShellBody>{children}</ShellBody>
      </QuickActionsProvider>
    </LedgerToastProvider>
  );
}

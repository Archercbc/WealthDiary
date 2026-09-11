"use client";

import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, Suspense } from "react";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") ?? "/";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const res = await signIn("credentials", {
      username,
      password,
      redirect: false,
      callbackUrl,
    });

    if (res?.error) {
      setError("帳號或密碼錯誤");
      setLoading(false);
      return;
    }

    // 刻意不關掉 loading：導頁完成前按鈕若變回「登入」會像是沒反應。
    // 也不需要 refresh()，認證只在 middleware 判斷，沒有頁面讀 session。
    router.replace(callbackUrl);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900 px-4">
      <div className="w-full max-w-sm">
        {/* Brand */}
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-2xl bg-white/10 backdrop-blur">
            <span className="text-3xl font-black text-white">A</span>
          </div>
          <h1 className="text-2xl font-extrabold text-white">Archer 的資產日記</h1>
          <p className="mt-1 text-sm text-slate-400">Archer&apos;s Wealth Diary</p>
        </div>

        {/* Login Card */}
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-2xl backdrop-blur-lg"
        >
          <div className="space-y-4">
            <div>
              <label htmlFor="username" className="mb-1 block text-xs font-bold text-slate-300">
                帳號
              </label>
              <input
                id="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-white/5 px-4 py-2.5 text-white placeholder-slate-500 outline-none transition focus:border-teal-500 focus:ring-1 focus:ring-teal-500"
                placeholder="輸入帳號"
              />
            </div>

            <div>
              <label htmlFor="password" className="mb-1 block text-xs font-bold text-slate-300">
                密碼
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-white/5 px-4 py-2.5 text-white placeholder-slate-500 outline-none transition focus:border-teal-500 focus:ring-1 focus:ring-teal-500"
                placeholder="輸入密碼"
              />
            </div>

            {error && (
              <div className="rounded-lg bg-red-500/10 px-3 py-2 text-center text-sm text-red-400">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-teal-600 px-4 py-2.5 font-bold text-white transition hover:bg-teal-500 disabled:opacity-50"
            >
              {loading ? "登入中..." : "登入"}
            </button>
          </div>

          <p className="mt-4 text-center text-xs text-slate-500">
            僅限授權使用者
          </p>
        </form>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900">
        <div className="text-white">載入中...</div>
      </div>
    }>
      <LoginForm />
    </Suspense>
  );
}

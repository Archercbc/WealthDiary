import postgres from "postgres";

type SqlClient = ReturnType<typeof postgres>;

// Next.js dev 會重新求值模組，若把連線池放在模組變數，
// 每次熱重載都會新建一組連線且舊的不會關閉，最終耗盡 Supabase pooler 連線。
// 掛在 globalThis 上可跨模組重新求值保留同一個池。
const globalForDb = globalThis as unknown as { __wealthDiarySql?: SqlClient };

export function getDb(): SqlClient {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("缺少 DATABASE_URL，請參考 .env.example 設定 Supabase 連線");
  }

  if (!globalForDb.__wealthDiarySql) {
    globalForDb.__wealthDiarySql = postgres(url, {
      ssl: "require",
      // max 必須 > 1：postgres.js 會把並行查詢 pipeline 到同一條連線，
      // Supabase 交易模式 pooler 不支援 pipeline，會讓請求卡住。
      max: Number(process.env.DATABASE_POOL_MAX ?? 5),
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: false, // 交易模式 pooler 不支援 prepared statements
    });
  }

  return globalForDb.__wealthDiarySql;
}

export type Sql = SqlClient;

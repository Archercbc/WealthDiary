import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

// 讀取 .env（不額外安裝 dotenv）
function loadEnv() {
  try {
    const raw = readFileSync(resolve(root, ".env"), "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // .env 不存在時略過
  }
}

async function runSqlFile(sql, label, filename) {
  const path = resolve(root, "sql", filename);
  const content = readFileSync(path, "utf8");
  console.log(`執行 ${label}: ${filename}`);
  await sql.unsafe(content);
  console.log(`完成 ${label}`);
}

loadEnv();

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("缺少 DATABASE_URL，請先設定 web/.env");
  process.exit(1);
}

const sql = postgres(url, {
  ssl: "require",
  max: 1,
  prepare: false,
});

try {
  await runSqlFile(sql, "schema", "schema.sql");
  await runSqlFile(sql, "seed", "seed.sql");
  console.log("資料庫初始化完成");
} catch (err) {
  console.error("初始化失敗:", err instanceof Error ? err.message : err);
  process.exit(1);
} finally {
  await sql.end();
}

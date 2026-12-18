import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// 讀取 web/.env（與其他 patch script 相同寫法）
function loadEnv() {
  try {
    for (const line of readFileSync(resolve(root, ".env"), "utf8").split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq === -1) continue;
      const k = t.slice(0, eq).trim();
      if (!process.env[k]) process.env[k] = t.slice(eq + 1).trim();
    }
  } catch {}
}

loadEnv();
const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });
const ddl = readFileSync(resolve(root, "sql", "patch-ledger.sql"), "utf8");
await sql.unsafe(ddl);
console.log("已套用 patch-ledger.sql（生活記帳：帳戶擴充 / 交易 / 模板 / 固定扣款）");
await sql.end();

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

if (!process.env.DATABASE_URL) {
  console.error("缺少 DATABASE_URL");
  process.exit(1);
}

const sql = postgres(process.env.DATABASE_URL, { ssl: "require", max: 1, prepare: false });
const patch = readFileSync(resolve(root, "sql", "patch-2338-dates.sql"), "utf8");

const before = await sql`
  select t.side, t.trade_date, t.title
  from trades t
  join securities s on s.id = t.security_id
  where s.symbol = '2338'
  order by t.trade_date, t.side
`;
console.log("before", before);

await sql.unsafe(patch);

const after = await sql`
  select t.side, t.trade_date, t.title
  from trades t
  join securities s on s.id = t.security_id
  where s.symbol = '2338'
  order by t.trade_date, t.side
`;
console.log("after", after);

await sql.end();

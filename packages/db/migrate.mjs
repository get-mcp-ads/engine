import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "drizzle");
const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
const client = new pg.Client({ connectionString: url });

await client.connect();
try {
  await client.query("CREATE TABLE IF NOT EXISTS _engine_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const done = new Set((await client.query("SELECT name FROM _engine_migrations")).rows.map((r) => r.name));
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const transactional = !/\bCONCURRENTLY\b/i.test(sql);
    const chunks = sql.split("--> statement-breakpoint");
    const statements = (transactional ? chunks : chunks.flatMap((c) => c.split(/;\s*\n/))).map((s) => s.trim()).filter(Boolean);
    if (transactional) await client.query("BEGIN");
    try {
      for (const statement of statements) await client.query(statement);
      await client.query("INSERT INTO _engine_migrations (name) VALUES ($1)", [file]);
      if (transactional) await client.query("COMMIT");
      console.log(`applied ${file}`);
    } catch (error) {
      if (transactional) await client.query("ROLLBACK");
      console.error(`failed ${file}: ${error.message}`);
      process.exit(1);
    }
  }
  console.log("database is up to date");
} finally {
  await client.end();
}

import { spawnSync } from "node:child_process";

const url = process.env.DATABASE_URL_TEST;
if (!url) {
  console.error("Set DATABASE_URL_TEST to a disposable local database, for example:");
  console.error("  createdb getmcpads_engine_test");
  console.error("  DATABASE_URL_TEST=postgresql://localhost:5432/getmcpads_engine_test pnpm test:db");
  process.exit(1);
}

let target;
try {
  target = new URL(url);
} catch {
  console.error("DATABASE_URL_TEST is not a valid PostgreSQL URL.");
  process.exit(1);
}
if (!["localhost", "127.0.0.1"].includes(target.hostname) || !/^\/\w+_test$/.test(target.pathname)) {
  console.error("DATABASE_URL_TEST must point to a local database whose name ends with _test. The suites write to it.");
  process.exit(1);
}

const env = {
  ...process.env,
  DATABASE_URL_TEST: url,
  LAUNCHER_DATABASE_URL_TEST: process.env.LAUNCHER_DATABASE_URL_TEST || url,
  RATE_DATABASE_URL_TEST: process.env.RATE_DATABASE_URL_TEST || url,
  ORG_PROVISIONING_DATABASE_URL_TEST: process.env.ORG_PROVISIONING_DATABASE_URL_TEST || url,
};

const execpath = process.env.npm_execpath ?? "";
const pnpm = (args) => (/pnpm/.test(execpath) ? [process.execPath, [execpath, ...args]] : ["pnpm", args]);
const run = (command, args) => spawnSync(command, args, { stdio: "inherit", env }).status ?? 1;

const migrated = spawnSync(process.execPath, ["packages/db/migrate.mjs"], { stdio: "inherit", env: { ...env, DATABASE_URL: url } });
if (migrated.status !== 0) process.exit(1);

let failed = false;
for (const name of ["@get-mcp-ads/data", "@get-mcp-ads/data-api", "@get-mcp-ads/web", "@get-mcp-ads/mcp"]) {
  if (run(...pnpm(["--filter", name, "exec", "vitest", "run"])) !== 0) failed = true;
}
process.exit(failed ? 1 : 0);

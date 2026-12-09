import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sqlClient } from "./sql-client";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";
import { callTool } from "../src/gateway";
import { withReportMemory } from "../src/client-memory-tools";
import { CLIENT_MEMORY_TARGET_INDEX_STATEMENTS, CLIENT_MEMORY_TARGET_STATEMENTS, ensureClientMemorySchema, resetClientMemorySchemaCache } from "@get-mcp-ads/db/client-memory";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";

const url = process.env.DATABASE_URL_TEST;
const local = !!url && /localhost|127\.0\.0\.1/.test(url);
const env = { TOKEN_ENCRYPTION_KEY: "a".repeat(64) };

type Payload = Record<string, any>;
const json = (result: { content: { type: string; text?: string }[] }) => JSON.parse(result.content[0].text!) as Payload;

describe.skipIf(!local)("client memory targets on PostgreSQL", () => {
  let sql: Sql;
  let close: () => Promise<void>;
  const org = crypto.randomUUID(), user = crypto.randomUUID(), clerk = `clerk_${user}`;
  let workspace = "";
  let account: BoundAccount;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const client = sqlClient(url!);
    sql = client.sql as unknown as Sql;
    close = client.close;
    resetClientMemorySchemaCache(sql as unknown as WorkspaceSql);
    expect(await ensureClientMemorySchema(sql as unknown as WorkspaceSql)).toBe(true);
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Maison Soleil','team')`;
    await sql`INSERT INTO users(id,clerk_user_id,email,name) VALUES(${user},${clerk},'nina@soleil.test','Nina')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'owner')`;
    [{ id: workspace }] = (await sql`SELECT id FROM workspaces WHERE org_id=${org} AND is_default`) as { id: string }[];
    await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids,metadata) VALUES(${org},'meta_ads','active','["act_123"]',${JSON.stringify({ available: [{ id: "act_123", label: "Soleil FR", currency: "EUR" }] })}::jsonb)`;
    account = {
      orgId: org, userId: user, clerkUserId: clerk, plan: "team", orgCreatedAt: new Date().toISOString(), dev: false,
      workspaces: [{ id: workspace, name: "Maison Soleil", permission: "write" }],
    };
  });

  afterAll(async () => {
    if (!sql) return;
    await sql`DELETE FROM client_journal WHERE org_id=${org}`;
    await sql`DELETE FROM client_memory_entries WHERE org_id=${org}`;
    await sql`DELETE FROM tool_events WHERE org_id=${org}`.catch(() => undefined);
    await sql`DELETE FROM orgs WHERE id=${org}`;
    await sql`DELETE FROM users WHERE id=${user}`;
    await close();
  });

  it("replays the target schema without effect", async () => {
    const run = (statement: string) => sql(Object.assign([statement], { raw: [statement] }) as unknown as TemplateStringsArray);
    for (let i = 0; i < 2; i++) for (const statement of CLIENT_MEMORY_TARGET_STATEMENTS) await run(statement);
    const [state] = (await sql`SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='client_memory_entries'::regclass AND pg_get_constraintdef(oid) LIKE '%target%'`) as { n: number }[];
    expect(state.n).toBe(1);
  });

  it("keeps the group-aware index when an older schema runs again", async () => {
    const run = (statement: string) => sql(Object.assign([statement], { raw: [statement] }) as unknown as TemplateStringsArray);
    const indexes = async () => (await sql`SELECT indexname, indexdef FROM pg_indexes WHERE indexname IN ('client_memory_entries_target_idx','client_memory_entries_target_group_idx') ORDER BY indexname`) as { indexname: string; indexdef: string }[];
    await run("DROP INDEX IF EXISTS client_memory_entries_target_group_idx");
    await run("DROP INDEX IF EXISTS client_memory_entries_target_idx");
    for (const statement of CLIENT_MEMORY_TARGET_STATEMENTS) await run(statement);
    expect((await indexes()).map((i) => i.indexdef.includes("group"))).toEqual([false]);

    resetClientMemorySchemaCache(sql as unknown as WorkspaceSql);
    expect(await ensureClientMemorySchema(sql as unknown as WorkspaceSql)).toBe(true);
    for (let i = 0; i < 2; i++) for (const statement of [...CLIENT_MEMORY_TARGET_STATEMENTS, ...CLIENT_MEMORY_TARGET_INDEX_STATEMENTS]) await run(statement);
    const after = await indexes();
    expect(after.map((i) => i.indexname)).toEqual(["client_memory_entries_target_group_idx", "client_memory_entries_target_idx"]);
    expect(after.every((i) => i.indexdef.includes("group") && i.indexdef.includes("month"))).toBe(true);

    const budget = (value: number, group?: { field: string; value: string }) =>
      callTool("remember", { action: "add", platform: "meta_ads", account_id: "act_123", target: { metric: "budget_month", value, direction: "max", currency: "EUR", ...(group ? { group } : {}) } }, account, sql, env);
    const saved = [await budget(3000), await budget(1200, { field: "market", value: "UK" }), await budget(800, { field: "market", value: "DE" })];
    for (const result of saved) expect(result.isError).not.toBe(true);
    expect((await budget(900, { field: "market", value: "uk" })).isError).toBe(true);
    await sql`DELETE FROM client_memory_entries WHERE org_id=${org} AND target->>'metric' = 'budget_month'`;
  });

  it("keeps the month-aware index when the group-aware schema runs again", async () => {
    const run = (statement: string) => sql(Object.assign([statement], { raw: [statement] }) as unknown as TemplateStringsArray);
    const before = readFileSync(join(__dirname, "..", "..", "..", "packages", "db", "drizzle", "0093_client_memory_target_index_lock.sql"), "utf8")
      .split("\n").filter((l) => /^(DO|CREATE)/.test(l)).map((l) => l.replace(/;$/, ""));
    expect(before).toHaveLength(3);
    for (let i = 0; i < 2; i++) for (const statement of [...CLIENT_MEMORY_TARGET_STATEMENTS, ...before]) await run(statement);
    const indexes = (await sql`SELECT indexdef FROM pg_indexes WHERE indexname IN ('client_memory_entries_target_idx','client_memory_entries_target_group_idx')`) as { indexdef: string }[];
    expect(indexes.map((i) => i.indexdef.includes("month"))).toEqual([true, true]);
    resetClientMemorySchemaCache(sql as unknown as WorkspaceSql);
    expect(await ensureClientMemorySchema(sql as unknown as WorkspaceSql)).toBe(true);
  });

  it("keeps a revenue target dated and planned by period for the whole client, beside the recurring one", async () => {
    const revenue = (value: number, extra: Record<string, unknown> = {}) =>
      callTool("remember", { action: "add", target: { metric: "revenue", value, direction: "min", currency: "EUR", ...extra } }, account, sql, env);
    const phasing = [{ from: "2026-12-01", to: "2026-12-15", amount: 600000 }, { from: "2026-12-16", to: "2026-12-31", amount: 400000 }];
    expect((await revenue(800000)).isError).not.toBe(true);
    const december = await revenue(1000000, { month: "2026-12", phasing });
    expect(december.isError).not.toBe(true);
    expect(json(december).line).toMatchObject({ text: "Target Revenue in 2026-12: at least 1000000 EUR, planned over 2 periods", target: { metric: "revenue", month: "2026-12", phasing } });
    const wrong = await revenue(1000000, { month: "2026-11", phasing: [{ from: "2026-11-01", to: "2026-11-30", amount: 900000 }] });
    expect(JSON.stringify(wrong)).toMatch(/not the monthly revenue of 1000000/);
    const memory = json(await callTool("get_client_memory", { include_journal: false }, account, sql, env));
    expect(memory.targets.filter((t: Payload) => t.metric === "revenue").map((t: Payload) => [t.value, t.month ?? null]).sort()).toEqual([[1000000, "2026-12"], [800000, null]]);
    await sql`DELETE FROM client_memory_entries WHERE org_id=${org} AND target->>'metric' = 'revenue'`;
  });

  it("keeps a monthly budget dated to one month beside the recurring one, and refuses a second for that month", async () => {
    const budget = (value: number, extra: Record<string, unknown> = {}) =>
      callTool("remember", { action: "add", platform: "meta_ads", account_id: "act_123", target: { metric: "budget_month", value, direction: "max", currency: "EUR", ...extra } }, account, sql, env);
    const phasing = [
      { from: "2026-12-01", to: "2026-12-06", share: 0.18 }, { from: "2026-12-07", to: "2026-12-13", share: 0.26 }, { from: "2026-12-14", to: "2026-12-20", share: 0.3 },
      { from: "2026-12-21", to: "2026-12-27", share: 0.16 }, { from: "2026-12-28", to: "2026-12-31", share: 0.1 },
    ];
    expect((await budget(150000)).isError).not.toBe(true);
    const december = await budget(200000, { month: "2026-12", phasing });
    expect(december.isError).not.toBe(true);
    expect(json(december).line).toMatchObject({ text: "Monthly budget in 2026-12: at most 200000 EUR, planned over 5 periods", target: { month: "2026-12", phasing } });
    const again = await budget(210000, { month: "2026-12" });
    expect(again.isError).toBe(true);
    expect(json(again).error).toMatchObject({ code: "MEMORY_DUPLICATE", conflict: "target" });
    const refused = await budget(200000, { month: "2026-12", phasing: phasing.slice(1) });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused)).toMatch(/must start on 2026-12-01/);

    const memory = json(await callTool("get_client_memory", { platform: "meta_ads", account_id: "act_123", include_journal: false }, account, sql, env));
    expect(memory.targets.filter((t: Payload) => t.metric === "budget_month").map((t: Payload) => [t.value, t.month ?? null]).sort()).toEqual([[150000, null], [200000, "2026-12"]]);
    await sql`DELETE FROM client_memory_entries WHERE org_id=${org} AND target->>'metric' = 'budget_month'`;
  });

  it("saves targets at three scopes, each with its Objective line", async () => {
    const client = await callTool("remember", { action: "add", target: { metric: "cpa", value: 40, direction: "max", currency: "eur", label: "purchase" } }, account, sql, env);
    expect(client.isError).not.toBe(true);
    expect(json(client).line).toMatchObject({ section: "objective", text: "Target CPA (purchase): at most 40 EUR", target: { metric: "cpa", value: 40, direction: "max", currency: "EUR", label: "purchase" }, platform: null });
    ids.client = json(client).line.id;

    const roas = await callTool("remember", { action: "add", section: "objective", text: "blended, 7-day click", target: { metric: "roas", value: 4, direction: "min" } }, account, sql, env);
    expect(json(roas).line.text).toBe("Target ROAS: at least 4x. blended, 7-day click");
    ids.roas = json(roas).line.id;

    const platform = await callTool("remember", { action: "add", platform: "meta_ads", target: { metric: "cpa", value: 38, direction: "max", currency: "EUR" } }, account, sql, env);
    expect(platform.isError).not.toBe(true);
    expect(json(platform).line).toMatchObject({ platform: null, account_id: null, text: "Target CPA on Meta Ads: at most 38 EUR", target: { platform: "meta_ads" } });
    ids.platform = json(platform).line.id;

    const scoped = await callTool("remember", { action: "add", platform: "meta_ads", account_id: "act_123", target: { metric: "cpa", value: 35, direction: "max", currency: "EUR" } }, account, sql, env);
    expect(json(scoped).line).toMatchObject({ platform: "meta_ads", account_id: "123", text: "Target CPA: at most 35 EUR" });
    expect(json(scoped).line.target).not.toHaveProperty("platform");
    ids.account = json(scoped).line.id;

    const free = await callTool("remember", { action: "add", section: "objective", text: "Conversion that counts: web purchase" }, account, sql, env);
    expect(json(free).line).toMatchObject({ target: null });
  });

  it("refuses a second target on the same scope, and invalid ones", async () => {
    const twice = await callTool("remember", { action: "add", target: { metric: "cpa", value: 30, direction: "max", currency: "EUR" } }, account, sql, env);
    expect(twice.isError).toBe(true);
    expect(json(twice).error).toMatchObject({ code: "MEMORY_DUPLICATE", id: ids.client, conflict: "target" });
    const band = await callTool("remember", { action: "add", target: { metric: "spend", value: 10000, direction: "min", currency: "EUR" } }, account, sql, env);
    expect(band.isError).not.toBe(true);
    ids.spend = json(band).line.id;
    for (const bad of [
      { action: "add", target: { metric: "roas", value: 4, direction: "min", currency: "EUR" } },
      { action: "add", section: "rules", target: { metric: "cpa", value: 1, direction: "max" } },
      { action: "add", platform: "meta_ads", text: "x" },
      { action: "add", platform: "nowhere_ads", target: { metric: "cpa", value: 1, direction: "max" } },
      { action: "add", platform: "meta_ads", account_id: "act_999", target: { metric: "cpa", value: 1, direction: "max" } },
    ]) {
      const refused = await callTool("remember", bad, account, sql, env);
      expect(refused.isError, JSON.stringify(bad)).toBe(true);
      expect(JSON.stringify(refused)).toMatch(/MEMORY_INVALID|ACCOUNT_NOT_ALLOWED/);
    }
  });

  it("returns the targets with list_accounts and get_client_memory", async () => {
    const listed = json(await callTool("list_accounts", {}, account, sql, env));
    const memory = listed.workspaces[0].clientMemory;
    const lines = memory.fiches.flatMap((f: Payload) => f.lines);
    expect(lines.find((l: Payload) => l.id === ids.client)).toMatchObject({ text: "Target CPA (purchase): at most 40 EUR" });
    expect(lines.find((l: Payload) => l.id === ids.client)).not.toHaveProperty("target");
    expect(memory.targets.find((t: Payload) => t.id === ids.client)).toMatchObject({ metric: "cpa", value: 40, text: "Target CPA (purchase): at most 40 EUR" });
    expect(lines.find((l: Payload) => l.text === "Conversion that counts: web purchase")).not.toHaveProperty("target");
    expect(memory.targets.map((t: Payload) => `${t.metric}:${t.scope}:${t.value}`).sort()).toEqual(["cpa:account:35", "cpa:client:40", "cpa:platform:38", "roas:client:4", "spend:client:10000"]);

    const forAccount = json(await callTool("get_client_memory", { platform: "meta_ads", account_id: "act_123", include_journal: false }, account, sql, env));
    expect(forAccount.targets.map((t: Payload) => `${t.metric}:${t.scope}:${t.value}`)).toEqual(["spend:client:10000", "cpa:account:35", "roas:client:4"]);
    const whole = json(await callTool("get_client_memory", { include_journal: false }, account, sql, env));
    expect(whole.targets).toHaveLength(5);
  });

  it("joins the applicable targets to a report", async () => {
    const report = { content: [{ type: "text", text: "{}" }], structuredContent: {} };
    const joined = await withReportMemory(sql, account, "meta_get_insights", { adAccountId: "act_123", datePreset: "last_7d" }, report);
    const memory = joined.structuredContent.clientMemory as Payload;
    expect(memory.targets.map((t: Payload) => `${t.metric}:${t.scope}`)).toEqual(["spend:client", "cpa:account", "roas:client"]);
    expect(String((joined.content[1] as { text: string }).text)).toContain("Target CPA on Meta Ads: at most 38 EUR");
  });

  it("edits a target, and lets a person's rewrite win over it", async () => {
    const updated = await callTool("remember", { action: "replace", id: ids.client, target: { metric: "cpa", value: 42, direction: "max", currency: "EUR" } }, account, sql, env);
    expect(json(updated).line).toMatchObject({ text: "Target CPA: at most 42 EUR", target: { value: 42 } });
    const rewritten = await callTool("remember", { action: "replace", id: ids.client, text: "CPA autour de 45 € en ce moment" }, account, sql, env);
    expect(json(rewritten).line).toMatchObject({ text: "CPA autour de 45 € en ce moment", target: null });
    const back = await callTool("remember", { action: "replace", id: ids.client, target: { metric: "cpa", value: 45, direction: "max", currency: "EUR" } }, account, sql, env);
    expect(json(back).line.text).toBe("Target CPA: at most 45 EUR");
    const cleared = await callTool("remember", { action: "replace", id: ids.client, target: null }, account, sql, env);
    expect(json(cleared).line).toMatchObject({ text: "Target CPA: at most 45 EUR", target: null });
    const moved = await callTool("remember", { action: "replace", id: ids.roas, section: "learned" }, account, sql, env);
    expect(json(moved).line).toMatchObject({ section: "learned", target: null });
    const clash = await callTool("remember", { action: "replace", id: ids.client, platform: "meta_ads", target: { metric: "cpa", value: 50, direction: "max", currency: "EUR" } }, account, sql, env);
    expect(json(clash).error).toMatchObject({ code: "MEMORY_DUPLICATE", id: ids.platform });
    await callTool("remember", { action: "remove", id: ids.platform }, account, sql, env);
    const again = await callTool("remember", { action: "replace", id: ids.client, platform: "meta_ads", target: { metric: "cpa", value: 50, direction: "max", currency: "EUR" } }, account, sql, env);
    expect(json(again).line).toMatchObject({ text: "Target CPA on Meta Ads: at most 50 EUR", target: { platform: "meta_ads" } });
  });

  it("accepts targets on every plan", async () => {
    const added = await callTool("remember", { action: "add", target: { metric: "ctr", value: 1.2, direction: "min" } }, { ...account, plan: "free" }, sql, env);
    expect(JSON.stringify(added)).not.toContain("PLAN_REQUIRED");
    const [row] = (await sql`SELECT count(*)::int AS n FROM client_memory_entries WHERE org_id=${org} AND target->>'metric' = 'ctr'`) as { n: number }[];
    expect(row.n).toBe(1);
  });
});

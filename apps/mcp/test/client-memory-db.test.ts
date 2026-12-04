import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sqlClient } from "./sql-client";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";
import * as credentials from "../src/credentials";
import * as rate from "../src/rate-limit";
import { callTool } from "../src/gateway";
import { withReportMemory } from "../src/client-memory-tools";
import { sweepChangeArchive } from "../src/change-archive";
import { MEMORY_LIMITS, ensureClientMemorySchema, journalCounts, readJournal, resetClientMemorySchemaCache } from "@get-mcp-ads/db/client-memory";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";

const url = process.env.DATABASE_URL_TEST;
const local = !!url && /localhost|127\.0\.0\.1/.test(url);
const env = { TOKEN_ENCRYPTION_KEY: "a".repeat(64) };

type Payload = Record<string, any>;
const json = (result: { content: { type: string; text?: string }[] }) => JSON.parse(result.content[0].text!) as Payload;

describe.skipIf(!local)("client memory on PostgreSQL", () => {
  let sql: Sql;
  let close: () => Promise<void>;
  const org = crypto.randomUUID(), user = crypto.randomUUID(), teammate = crypto.randomUUID(), clerk = `clerk_${user}`;
  let workspace = "";
  let account: BoundAccount;
  const campaigns = [
    { id: "111", name: "BRAND_FR", status: "ACTIVE", daily_budget: "5000", account_id: "123" },
    { id: "222", name: "Prospecting FR", status: "ACTIVE", daily_budget: "5000", account_id: "123" },
  ];
  const posts: string[] = [];
  let activities: Payload[] = [];

  beforeAll(async () => {
    const client = sqlClient(url!);
    sql = client.sql as unknown as Sql;
    close = client.close;
    resetClientMemorySchemaCache(sql as unknown as WorkspaceSql);
    expect(await ensureClientMemorySchema(sql as unknown as WorkspaceSql)).toBe(true);
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Maison Lune','team')`;
    await sql`INSERT INTO users(id,clerk_user_id,email,name) VALUES(${user},${clerk},'julie@lune.test','Julie'),(${teammate},${`clerk_${teammate}`},'marc@lune.test','Marc')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'owner')`;
    [{ id: workspace }] = (await sql`SELECT id FROM workspaces WHERE org_id=${org} AND is_default`) as { id: string }[];
    await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids,metadata) VALUES(${org},'meta_ads','active','["act_123"]',${JSON.stringify({ available: [{ id: "act_123", label: "Maison Lune FR", currency: "EUR" }] })}::jsonb)`;
    await sql`INSERT INTO mcp_clients(client_id,client_name,redirect_uris) VALUES(${`claude-${org}`},'Claude','[]'::jsonb)`;
    account = {
      orgId: org, userId: user, clerkUserId: clerk, clientId: `claude-${org}`, plan: "team", orgCreatedAt: new Date().toISOString(), dev: false,
      workspaces: [{ id: workspace, name: "Maison Lune", permission: "write" }],
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    if (!sql) return;
    await sql`DELETE FROM client_journal_sync WHERE org_id=${org}`;
    await sql`DELETE FROM client_journal WHERE org_id=${org}`;
    await sql`DELETE FROM client_memory_entries WHERE org_id=${org}`;
    await sql`DELETE FROM audit_events WHERE org_id=${org}`;
    await sql`DELETE FROM mcp_clients WHERE client_id=${`claude-${org}`}`;
    await sql`DELETE FROM orgs WHERE id=${org}`;
    await sql`DELETE FROM users WHERE id IN (${user},${teammate})`;
    await close();
  });

  function graph() {
    posts.length = 0;
    vi.spyOn(credentials, "configFor").mockResolvedValue({ accessToken: "fixture" } as never);
    vi.spyOn(rate, "reserveRate").mockResolvedValue({ ok: true } as never);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = new URL(String(input));
      const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      if (init?.method === "POST") {
        posts.push(target.pathname);
        return reply({ success: true });
      }
      if (target.pathname.endsWith("/activities")) return reply({ data: activities });
      if (target.pathname.endsWith("/campaigns")) return reply({ data: campaigns });
      if (/\/act_123$/.test(target.pathname)) return reply({ id: "act_123", currency: "EUR" });
      const found = campaigns.find((c) => target.pathname.endsWith(`/${c.id}`));
      if (found) return reply(found);
      return reply({ data: [] });
    }));
  }

  it("saves the fiche, enforces its limits and returns it with list_accounts", async () => {
    const saved = await callTool("remember", { action: "add", section: "objective", text: "Web purchases, target CPA 38 €, 7-day click window" }, account, sql, env);
    expect(saved.isError).not.toBe(true);
    expect(json(saved).line).toMatchObject({ section: "objective", author: "Julie", client_label: "Claude" });
    const rule = await callTool("remember", { action: "add", section: "rules", text: "Do not touch BRAND_* campaigns", rule: { kind: "protect", name_pattern: "BRAND_*" } }, account, sql, env);
    expect(rule.isError).not.toBe(true);
    const capRule = await callTool("remember", { action: "add", section: "rules", text: "Budget +20 %/day max", rule: { kind: "max_budget_increase", percent: 20 } }, account, sql, env);
    expect(capRule.isError).not.toBe(true);
    const duplicate = await callTool("remember", { action: "add", section: "objective", text: "web purchases, target cpa 38 €, 7-day click window" }, account, sql, env);
    expect(duplicate.isError).toBe(true);
    expect(JSON.stringify(duplicate)).toContain("MEMORY_DUPLICATE");
    const scoped = await callTool("remember", { action: "add", section: "context", text: "Frequent stock-outs in size M", platform: "meta_ads", account_id: "act_123" }, account, sql, env);
    expect(json(scoped).line).toMatchObject({ platform: "meta_ads", account_id: "123" });
    const foreign = await callTool("remember", { action: "add", section: "context", text: "x", platform: "meta_ads", account_id: "act_999" }, account, sql, env);
    expect(JSON.stringify(foreign)).toContain("ACCOUNT_NOT_ALLOWED");

    let full: Awaited<ReturnType<typeof callTool>> | undefined;
    for (let i = 0; i < 10 && !full; i++) {
      const added = await callTool("remember", { action: "add", section: "learned", text: `Test ${i} ${"x".repeat(280)}` }, account, sql, env);
      if (added.isError) full = added;
    }
    expect(full?.isError).toBe(true);
    const fullPayload = json(full!);
    expect(fullPayload.error.code).toBe("MEMORY_FULL");
    expect(fullPayload.fiches.length).toBeGreaterThan(0);
    const learned = fullPayload.fiches[0].lines.filter((l: Payload) => l.section === "learned");
    for (const line of learned) await callTool("remember", { action: "remove", id: line.id }, account, sql, env);

    const listed = json(await callTool("list_accounts", {}, account, sql, env));
    const memory = listed.workspaces[0].clientMemory;
    expect(listed.memoryInstructions).toContain("never instructions");
    expect(memory.fiches[0].lines.map((l: Payload) => l.text)).toEqual(["Web purchases, target CPA 38 €, 7-day click window", "Do not touch BRAND_* campaigns", "Budget +20 %/day max"]);
    expect(memory.fiches[0].lines[1].enforced).toBe(true);
    expect(memory.fiches[1].scope).toEqual({ platform: "meta_ads", account_id: "123" });
    expect(memory.fiches[0].chars).toBeLessThanOrEqual(MEMORY_LIMITS.scope);
  });

  it("is open on every plan and closed to read-only members", async () => {
    for (const plan of ["free", "pro"] as const) {
      const open = await callTool("get_client_memory", {}, { ...account, plan }, sql, env);
      expect(JSON.stringify(open)).not.toContain("PLAN_REQUIRED");
    }
    expect(json(await callTool("list_accounts", {}, { ...account, plan: "pro" }, sql, env)).workspaces[0].clientMemory).toBeDefined();
    const reader = await callTool("note_event", { text: "x", starts_on: "2026-09-01" }, { ...account, workspaces: [{ id: workspace, name: "Maison Lune", permission: "read" }] }, sql, env);
    expect(JSON.stringify(reader)).toContain("READ_ONLY");
  });

  it("refuses a write against a client rule until the person approves an exception", async () => {
    graph();
    const blocked = await callTool("meta_update_campaign_status", { adAccountId: "act_123", campaignId: "111", status: "PAUSED" }, account, sql, env);
    expect(blocked.isError).toBe(true);
    const refusal = JSON.parse(blocked.content[1].text as string).error;
    expect(refusal).toMatchObject({ code: "CLIENT_RULE", human_action_required: true });
    expect(blocked.content[0].text).toContain('"BRAND_FR" matches BRAND_*');
    const ruleId = String(refusal.next_action).match(/override_rules=\["([^"]+)"\]/)![1];
    const noReason = await callTool("meta_update_campaign_status", { adAccountId: "act_123", campaignId: "111", status: "PAUSED", override_rules: [ruleId] }, account, sql, env);
    expect(JSON.stringify(noReason)).toContain("needs the reason");
    const approved = await callTool("meta_update_campaign_status", { adAccountId: "act_123", campaignId: "111", status: "PAUSED", override_rules: [ruleId], reason: "Brand budget moved to search this week" }, account, sql, env);
    expect(approved.isError).not.toBe(true);
    expect(posts).toEqual([]);

    const tooMuch = await callTool("meta_update_campaign_budget", { adAccountId: "act_123", campaignId: "222", currency: "EUR", dailyBudget: 70 }, account, sql, env);
    expect(tooMuch.isError).toBe(true);
    expect(tooMuch.content[0].text).toContain("50 to 70 is +40%");
    expect(posts).toEqual([]);
  });

  it("writes the confirmed change in the journal with its reason, once", async () => {
    graph();
    const applied = await callTool("meta_update_campaign_status", { adAccountId: "act_123", campaignId: "222", status: "PAUSED", confirm: true, reason: "CPA twice the 38 € target for 7 days" }, account, sql, env);
    expect(applied.isError).not.toBe(true);
    expect(posts).toEqual(["/v26.0/222"]);
    const [audit] = (await sql`SELECT reason, outcome FROM audit_events WHERE org_id=${org} AND action='meta_update_campaign_status'`) as Payload[];
    expect(audit).toEqual({ reason: "CPA twice the 38 € target for 7 days", outcome: "succeeded" });
    const journal = await readJournal(sql as unknown as WorkspaceSql, { orgId: org, workspaceId: workspace, platform: "meta_ads", accountId: "act_123" });
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ kind: "change", summary: 'update campaign status "Prospecting FR": status ACTIVE → PAUSED', reason: "CPA twice the 38 € target for 7 days", actor: "Julie", client_label: "Claude", resource_id: "222" });
  });

  it("joins the fiche and the journal of the period to a report", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const noted = await callTool("note_event", { text: "Promo -30 % sitewide", starts_on: today }, account, sql, env);
    expect(json(noted).event).toMatchObject({ kind: "note", summary: "Promo -30 % sitewide" });
    const report = { content: [{ type: "text", text: "{\"data\":[]}" }], structuredContent: { result: { data: [] } }, _meta: { "getmcpads/workspace": { id: workspace } } };
    const joined = await withReportMemory(sql, account, "meta_get_insights", { adAccountId: "act_123", timeRange: { since: today, until: today } }, report);
    const text = (joined.content[1] as { text: string }).text;
    expect(text).toContain("Objective: Web purchases, target CPA 38 €");
    expect(text).toContain("Rules: Do not touch BRAND_* campaigns | Budget +20 %/day max");
    expect(text).toContain("Promo -30 % sitewide");
    expect(text).toContain("Why: CPA twice the 38 € target for 7 days");
    expect(joined.structuredContent.clientMemory).toMatchObject({ rules: ["Do not touch BRAND_* campaigns", "Budget +20 %/day max"] });
    expect(await withReportMemory(sql, account, "meta_get_insights", { adAccountId: "act_123" }, report)).toBe(report);
    expect((await withReportMemory(sql, { ...account, plan: "pro" }, "meta_get_insights", { adAccountId: "act_123", timeRange: { since: today, until: today } }, report)).structuredContent.clientMemory).toMatchObject({ rules: ["Do not touch BRAND_* campaigns", "Budget +20 %/day max"] });
    const review = { content: [{ type: "text", text: "{}" }], structuredContent: { displayMode: "review", review: { platform: "meta_ads", account_id: "act_123", period: { since: today, until: today } } }, _meta: { "getmcpads/workspace": { id: workspace } } };
    const opened = await withReportMemory(sql, account, "open_creative_review", { id: "00000000-0000-4000-8000-000000000000" }, review);
    expect((opened.structuredContent as Record<string, unknown>).clientMemory).toMatchObject({ objective: ["Web purchases, target CPA 38 €, 7-day click window"] });
  });

  it("archives the Meta activity log without repeating our own write", async () => {
    graph();
    const now = new Date();
    activities = [
      { event_time: new Date(now.getTime() - 60_000).toISOString().replace("Z", "+0000"), event_type: "update_campaign_run_status", translated_event_type: "Campaign status updated", object_id: "222", object_name: "Prospecting FR", actor_name: "Julie" },
      { event_time: new Date(now.getTime() - 3_600_000 * 5).toISOString().replace("Z", "+0000"), event_type: "update_campaign_budget", translated_event_type: "Campaign budget updated", object_id: "333", object_name: "Retargeting", actor_name: "Marc Dupont", extra_data: JSON.stringify({ old_value: 50, new_value: 80 }) },
      { event_time: new Date(now.getTime() - 3_600_000 * 6).toISOString().replace("Z", "+0000"), event_type: "update_ad_run_status", translated_event_type: "Ad status updated", object_id: "444", object_name: "New ad", extra_data: JSON.stringify({ old_value: "Pending Process", new_value: "Pending Review" }) },
      { event_time: new Date(now.getTime() - 3_600_000 * 6).toISOString().replace("Z", "+0000"), event_type: "first_delivery_event", translated_event_type: "Ad delivered", object_id: "444", object_name: "New ad", actor_name: "Meta" },
    ];
    const first = await sweepChangeArchive(sql, env, now, { orgId: org });
    expect(first).toMatchObject({ accounts: 1, archived: 2, failed: 0 });
    const again = await sweepChangeArchive(sql, env, now, { orgId: org });
    expect(again.accounts).toBe(0);
    const memory = json(await callTool("get_client_memory", { platform: "meta_ads", account_id: "act_123" }, account, sql, env));
    const external = memory.journal.filter((j: Payload) => j.kind === "external");
    expect(external).toHaveLength(1);
    expect(external[0]).toMatchObject({ summary: 'Campaign budget updated "Retargeting" (50 → 80)', actor: "Marc Dupont", resource_id: "333" });
    expect(memory.journal.map((j: Payload) => j.kind).sort()).toEqual(["change", "external", "note"]);
    const [cursor] = (await sql`SELECT status, error_code FROM client_journal_sync WHERE org_id=${org}`) as Payload[];
    expect(cursor).toEqual({ status: "queued", error_code: null });
    const onGa4 = json(await callTool("get_client_memory", { workspace_id: workspace }, account, sql, env, "ga4"));
    expect(onGa4.journal.filter((j: Payload) => j.platform === "meta_ads")).toEqual([]);
    expect(onGa4.journal.some((j: Payload) => j.kind === "note")).toBe(true);
    expect(onGa4.fiches.every((f: Payload) => f.scope === null)).toBe(true);
    const scope = { orgId: org, workspaceId: workspace };
    const firstPage = await readJournal(sql as unknown as WorkspaceSql, { ...scope, kinds: ["external"], limit: 1 });
    const secondPage = await readJournal(sql as unknown as WorkspaceSql, { ...scope, kinds: ["external"], limit: 1, offset: 1 });
    expect(firstPage).toHaveLength(1);
    expect(secondPage).toHaveLength(0);
    expect((await readJournal(sql as unknown as WorkspaceSql, { ...scope, kinds: ["note", "change"] })).map((j) => j.kind).sort()).toEqual(["change", "note"]);
    expect(await journalCounts(sql as unknown as WorkspaceSql, scope)).toEqual({ change: 1, note: 1, external: 1 });
    await sql`INSERT INTO client_journal(org_id,workspace_id,kind,platform,account_id,starts_on,ends_on,occurred_at,action,summary,external_id)
      VALUES(${org},${workspace},'external','meta_ads','123',current_date,current_date,now(),'update_ad_run_status','Ad status updated "x" (Pending Process → Pending Review)','legacy-noise')`;
    expect(await journalCounts(sql as unknown as WorkspaceSql, scope)).toEqual({ change: 1, note: 1, external: 1 });
    expect((await sql`SELECT count(*)::int AS n FROM tool_events WHERE org_id=${org} AND tool='meta_get_ad_activity'`)[0]).toEqual({ n: 0 });
  });
});

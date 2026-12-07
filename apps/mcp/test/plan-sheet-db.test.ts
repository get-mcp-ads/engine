import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sqlClient } from "./sql-client";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";
import { readXlsx, type Grid } from "../src/media-plan/grid";
import { MediaError } from "../src/launcher/errors";
import { ensureClientMemorySchema, resetClientMemorySchemaCache } from "@get-mcp-ads/db/client-memory";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";

const url = process.env.DATABASE_URL_TEST;
const local = !!url && /localhost|127\.0\.0\.1/.test(url);
const env = { TOKEN_ENCRYPTION_KEY: "a".repeat(64) };

const drive = vi.hoisted(() => ({ grid: null as unknown, version: "v1", fail: null as Error | null, reads: 0 }));
vi.mock("../src/plan-sheets/read", () => {
  const meta = () => ({ provider: "google_drive", connectionId: "00000000-0000-4000-8000-000000000001", fileId: "1AbCdEfGhIjKlMnOpQrSt", name: "media-plan-december-2026.xlsx", mimeType: "application/vnd.google-apps.spreadsheet", version: drive.version, kind: "google_sheet", byteLength: 0 });
  return {
    openPlanSheet: async (_sql: unknown, _env: unknown, _account: unknown, link: string) =>
      link.includes("nobody") ? { status: "connect_required", provider: "google_drive", connectUrl: "https://app.example.test/go?t=x", reason: "Connect Google Drive once in this workspace." } : { meta: meta() },
    readPlanSheet: async (_sql: unknown, _env: unknown, _owner: unknown, _source: unknown, options: { knownVersion?: string | null } = {}) => {
      if (drive.fail) throw drive.fail;
      if (options.knownVersion && options.knownVersion === drive.version) return { meta: meta(), grid: null };
      drive.reads++;
      return { meta: meta(), grid: drive.grid };
    },
  };
});

const { callTool } = await import("../src/gateway");
const { sweepPlanSheets } = await import("../src/plan-sheets/sweep");

const fixture = () => readXlsx(new Uint8Array(readFileSync(join(__dirname, "fixtures", "plan-sheet-2026-12.xlsx"))));
const setCell = (grid: Grid, ref: string, value: number) => { grid.sheets[0].cells.find((c) => c.ref === ref)!.value = value; };
const SHEET_URL = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrSt/edit";
const MAPPING = {
  header_row: 4,
  platform: { column: "A", values: { Meta: "meta_ads", "Google Ads": "google_ads", TikTok: "tiktok_ads", Total: "client", "Weekly share": null } },
  account_id: "C",
  periods: [
    { column: "E", from: "2026-12-01", to: "2026-12-06" }, { column: "F", from: "2026-12-07", to: "2026-12-13" }, { column: "G", from: "2026-12-14", to: "2026-12-20" },
    { column: "H", from: "2026-12-21", to: "2026-12-27" }, { column: "I", from: "2026-12-28", to: "2026-12-31" },
  ],
  amount: "D",
  revenue: "J",
  currency: "EUR",
};
type Payload = Record<string, any>;
const json = (result: { content: { type: string; text?: string }[] }) => JSON.parse(result.content[0].text!) as Payload;

describe.skipIf(!local)("linked plan sheets on PostgreSQL", () => {
  let sql: Sql;
  let close: () => Promise<void>;
  const org = crypto.randomUUID(), user = crypto.randomUUID(), clerk = `clerk_${user}`;
  let workspace = "";
  let account: BoundAccount;
  let linkId = "";
  let handId = "";

  const lines = async () => (await sql`SELECT id::text AS id, platform, account_id, target, plan_link_id::text AS plan_link_id, text, updated_at::text AS updated_at FROM client_memory_entries WHERE org_id=${org} AND deleted_at IS NULL ORDER BY platform NULLS FIRST, account_id`) as Payload[];
  const sheetLines = async () => (await lines()).filter((l) => l.plan_link_id);
  const link = async () => ((await sql`SELECT * FROM plan_sheet_links WHERE id=${linkId}`) as Payload[])[0];
  const due = async () => { await sql`UPDATE plan_sheet_links SET next_check_at = now() - interval '1 minute' WHERE id=${linkId}`; };
  const sweep = () => sweepPlanSheets(sql, env as never, { reader: undefined });

  beforeAll(async () => {
    const client = sqlClient(url!);
    sql = client.sql as unknown as Sql;
    close = client.close;
    resetClientMemorySchemaCache(sql as unknown as WorkspaceSql);
    expect(await ensureClientMemorySchema(sql as unknown as WorkspaceSql)).toBe(true);
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Example Store','team')`;
    await sql`INSERT INTO users(id,clerk_user_id,email,name) VALUES(${user},${clerk},'lea@agency.test','Lea')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'owner')`;
    [{ id: workspace }] = (await sql`SELECT id FROM workspaces WHERE org_id=${org} AND is_default`) as { id: string }[];
    const connect = (platform: string, id: string) => sql`INSERT INTO ad_connections(org_id,platform,status,account_ids,metadata) VALUES(${org},${platform},'active',${JSON.stringify([id])}::jsonb,${JSON.stringify({ available: [{ id, label: id, currency: "EUR" }] })}::jsonb)`;
    await connect("meta_ads", "act_100200300400500");
    await connect("google_ads", "1234567890");
    await connect("tiktok_ads", "7000000000000000001");
    account = {
      orgId: org, userId: user, clerkUserId: clerk, plan: "team", orgCreatedAt: new Date().toISOString(), dev: false,
      workspaces: [{ id: workspace, name: "Example Store", permission: "write" }],
    };
    drive.grid = fixture();
  });

  afterAll(async () => {
    if (!sql) return;
    await sql`DELETE FROM client_journal WHERE org_id=${org}`;
    await sql`DELETE FROM client_memory_entries WHERE org_id=${org}`;
    await sql`DELETE FROM plan_sheet_links WHERE org_id=${org}`;
    await sql`DELETE FROM tool_events WHERE org_id=${org}`.catch(() => undefined);
    await sql`DELETE FROM orgs WHERE id=${org}`;
    await sql`DELETE FROM users WHERE id=${user}`;
    await close();
  });

  it("answers connect_required when no Drive connection reads the link", async () => {
    const out = await callTool("link_plan_sheet", { url: "https://docs.google.com/spreadsheets/d/nobodyCanReadThis/edit", mapping: MAPPING }, account, sql, env);
    expect(json(out)).toMatchObject({ linked: false, status: "connect_required", connectUrl: expect.stringContaining("/go") });
  });

  it("returns the tabs and the first rows when no mapping is given", async () => {
    const out = json(await callTool("link_plan_sheet", { url: SHEET_URL }, account, sql, env));
    expect(out.status).toBe("mapping_required");
    expect(out.file.tabs).toEqual([{ name: "December 2026 plan", rows: 12, columns: 11 }]);
    expect(out.sheet.rows.find((r: string) => r.startsWith("4\t"))).toMatch(/^4\tA4=Platform\tB4=Account\tC4=Account ID\tD4=Monthly budget/);
  });

  it("previews the targets per scope and month, and writes nothing", async () => {
    const hand = await callTool("remember", { action: "add", platform: "meta_ads", account_id: "act_100200300400500", target: { metric: "budget_month", value: 45000, direction: "max", currency: "EUR", month: "2026-12" } }, account, sql, env);
    handId = json(hand).line.id;
    const out = json(await callTool("link_plan_sheet", { url: SHEET_URL, mapping: MAPPING }, account, sql, env));
    expect(out.preview).toBe(true);
    expect(out.errors).toEqual([]);
    expect(out.months[0]).toMatchObject({ month: "2026-12", client: 370000, platforms: { google_ads: 300000, meta_ads: 50000, tiktok_ads: 20000 } });
    expect(out.targets.filter((t: Payload) => t.metric === "budget_month").map((t: Payload) => [t.scope, t.platform, t.account_id, t.value])).toEqual([
      ["client", null, null, 370000], ["account", "google_ads", "1234567890", 300000], ["account", "meta_ads", "100200300400500", 50000], ["account", "tiktok_ads", "7000000000000000001", 20000],
    ]);
    expect(out.conflicts).toEqual([{ id: handId, text: expect.stringContaining("45000"), saved_by: "a person" }]);
    expect(out.confirmToken).toEqual(expect.any(String));
    expect(await sheetLines()).toEqual([]);
    expect(((await sql`SELECT count(*)::int AS n FROM plan_sheet_links WHERE org_id=${org}`) as Payload[])[0].n).toBe(0);
  });

  it("confirms with the sealed token and a reason; the person's line wins and is untouched", async () => {
    const preview = json(await callTool("link_plan_sheet", { url: SHEET_URL, mapping: MAPPING }, account, sql, env));
    const noReason = await callTool("link_plan_sheet", { url: SHEET_URL, mapping: MAPPING, confirm_token: preview.confirmToken }, account, sql, env);
    expect(json(noReason).error.code).toBe("REASON_REQUIRED");
    const other = await callTool("link_plan_sheet", { url: SHEET_URL, mapping: { ...MAPPING, amount: "D", revenue: undefined }, confirm_token: preview.confirmToken, reason: "x" }, account, sql, env);
    expect(json(other).error.code).toBe("PREVIEW_EXPIRED");

    const before = (await lines()).find((l) => l.id === handId)!;
    const done = json(await callTool("link_plan_sheet", { url: SHEET_URL, mapping: MAPPING, confirm_token: preview.confirmToken, reason: "December media plan approved by the client" }, account, sql, env));
    expect(done.linked).toBe(true);
    linkId = done.link.id;
    expect(done.not_written).toEqual([{ id: handId, text: before.text }]);
    expect((await lines()).find((l) => l.id === handId)).toEqual(before);
    const owned = await sheetLines();
    expect(owned.filter((l) => l.target.metric === "budget_month").map((l) => [l.platform, l.account_id, l.target.platform ?? null, l.target.value])).toEqual([
      [null, null, null, 370000], ["google_ads", "1234567890", null, 300000], ["tiktok_ads", "7000000000000000001", null, 20000],
    ]);
    expect(done.link).toMatchObject({ status: "ok", targets: owned.length, file: "media-plan-december-2026.xlsx", tab: "December 2026 plan" });
    const [journal] = (await sql`SELECT action, summary, reason, actor FROM client_journal WHERE org_id=${org} AND action='link_plan_sheet'`) as Payload[];
    expect(journal).toMatchObject({ reason: "December media plan approved by the client", summary: expect.stringMatching(/^Linked plan sheet "media-plan-december-2026.xlsx" \(December 2026 plan\): \d targets? for 2026-12$/) });
  });

  it("is what the client memory holds for the month, and appears in get_client_memory", async () => {
    const google = json(await callTool("get_client_memory", { platform: "google_ads", account_id: "1234567890", include_journal: false }, account, sql, env)).targets as Payload[];
    const budget = google.find((t) => t.metric === "budget_month" && t.scope === "account")!;
    expect(budget).toMatchObject({ value: 300000, month: "2026-12", phasing: expect.arrayContaining([{ from: "2026-12-14", to: "2026-12-20", amount: 90000 }]) });
    const memory = json(await callTool("get_client_memory", {}, account, sql, env));
    expect(memory.plan_sheets).toEqual([expect.objectContaining({ id: linkId, status: "ok", last_checked_at: expect.any(String), next_check_at: expect.any(String) })]);
    const inventory = json(await callTool("list_accounts", {}, account, sql, env));
    expect(inventory.workspaces[0].clientMemory.planSheets).toEqual([expect.objectContaining({ id: linkId, status: "ok" })]);
  });

  it("refuses to edit or remove a sheet line by hand, and a hand target on the sheet's key", async () => {
    const line = (await sheetLines()).find((l) => l.platform === "google_ads" && l.target.metric === "budget_month")!;
    const replace = json(await callTool("remember", { action: "replace", id: line.id, text: "edited" }, account, sql, env));
    expect(replace.error.code).toBe("MEMORY_FROM_SHEET");
    const remove = json(await callTool("remember", { action: "remove", id: line.id }, account, sql, env));
    expect(remove.error.code).toBe("MEMORY_FROM_SHEET");
    const add = json(await callTool("remember", { action: "add", platform: "google_ads", account_id: "1234567890", target: { metric: "budget_month", value: 1, direction: "max", currency: "EUR", month: "2026-12" } }, account, sql, env));
    expect(add.error).toMatchObject({ code: "MEMORY_FROM_SHEET", plan_link_id: linkId });
  });

  it("does not read the file again while its version is unchanged", async () => {
    const before = await sheetLines();
    const reads = drive.reads;
    await due();
    const out = await sweep();
    expect(out).toMatchObject({ checked: 1, unchanged: 1, changed: 0 });
    expect(drive.reads).toBe(reads);
    expect(await sheetLines()).toEqual(before);
    expect(new Date((await link()).next_check_at).getTime()).toBeGreaterThan(Date.now() + 55 * 60_000);
    expect((await sweep()).checked).toBe(0);
  });

  it("replaces its own targets at once when the sheet changed, and keeps the person's line", async () => {
    const hand = (await lines()).find((l) => l.id === handId)!;
    const grid = fixture();
    setCell(grid, "D6", 400000); setCell(grid, "G6", 190000);
    setCell(grid, "D8", 470000); setCell(grid, "G8", 211000);
    drive.grid = grid; drive.version = "v2";
    await due();
    expect(await sweep()).toMatchObject({ checked: 1, changed: 1 });
    const owned = await sheetLines();
    const google = owned.find((l) => l.platform === "google_ads" && l.target.metric === "budget_month")!;
    expect(google.target.value).toBe(400000);
    expect(google.target.phasing[2]).toEqual({ from: "2026-12-14", to: "2026-12-20", amount: 190000 });
    expect(owned.find((l) => !l.platform && l.target.metric === "budget_month")!.target.value).toBe(470000);
    expect((await lines()).find((l) => l.id === handId)).toEqual(hand);
    expect(await link()).toMatchObject({ version: "v2", status: "ok", failures: 0 });
    const journal = (await sql`SELECT action, reason FROM client_journal WHERE org_id=${org} AND action='refresh_plan_sheet'`) as Payload[];
    expect(journal).toEqual([{ action: "refresh_plan_sheet", reason: "The linked plan sheet was edited." }]);

    const removed = fixture();
    removed.sheets[0].cells = removed.sheets[0].cells.filter((c) => c.row !== 7);
    drive.grid = removed; drive.version = "v3";
    await due();
    expect(await sweep()).toMatchObject({ changed: 1 });
    expect((await sheetLines()).some((l) => l.platform === "tiktok_ads")).toBe(false);
  });

  it("keeps the previous targets and records the error when the sheet cannot be read or no longer matches", async () => {
    const before = await sheetLines();
    drive.fail = new MediaError("SOURCE_ACCESS", "This source file cannot be read. Check the connection, link expiry and download permissions.");
    await due();
    expect(await sweep()).toMatchObject({ failed: 1 });
    expect(await link()).toMatchObject({ status: "failing", error_code: "SOURCE_ACCESS", failures: 1 });
    expect(await sheetLines()).toEqual(before);

    drive.fail = null;
    const renamed = fixture();
    Object.assign(renamed.sheets[0].cells.find((c) => c.ref === "D6")!, { value: "about a million", text: "about a million" });
    drive.grid = renamed; drive.version = "v4";
    await due();
    expect(await sweep()).toMatchObject({ failed: 1 });
    expect(await link()).toMatchObject({ status: "failing", error_code: "SHEET_INVALID", failures: 2, error_message: expect.stringContaining('D6: not a number ("about a million")') });
    expect(await sheetLines()).toEqual(before);
    const memory = json(await callTool("get_client_memory", {}, account, sql, env));
    expect(memory.plan_sheets[0]).toMatchObject({ status: "failing", error: { code: "SHEET_INVALID" } });

    drive.grid = fixture(); drive.version = "v5";
    await due();
    expect(await sweep()).toMatchObject({ changed: 1 });
    expect(await link()).toMatchObject({ status: "ok", error_code: null, failures: 0 });
  });

  it("takes over the person's line when asked at confirmation", async () => {
    const preview = json(await callTool("link_plan_sheet", { url: SHEET_URL, mapping: MAPPING, take_over_saved: true }, account, sql, env));
    expect(preview.conflicts).toEqual([]);
    expect(preview.replaces_link).toBe(linkId);
    const done = json(await callTool("link_plan_sheet", { url: SHEET_URL, mapping: MAPPING, take_over_saved: true, confirm_token: preview.confirmToken, reason: "The sheet is the reference" }, account, sql, env));
    expect(done).toMatchObject({ linked: true, link: { id: linkId } });
    const meta = (await lines()).find((l) => l.id === handId)!;
    expect(meta).toMatchObject({ plan_link_id: linkId, target: { value: 50000, direction: "exact", month: "2026-12" } });
  });

  it("unlinks in two steps, removing its targets or keeping them as ordinary lines", async () => {
    const preview = json(await callTool("unlink_plan_sheet", { id: linkId, keep_targets: true }, account, sql, env));
    expect(preview.effect).toMatch(/stay as ordinary lines/);
    const count = (await sheetLines()).length;
    const done = json(await callTool("unlink_plan_sheet", { id: linkId, keep_targets: true, confirm_token: preview.confirmToken, reason: "Plan frozen" }, account, sql, env));
    expect(done).toMatchObject({ unlinked: true, targets: count, kept: true });
    expect(await sheetLines()).toEqual([]);
    expect((await lines()).filter((l) => l.target?.month === "2026-12")).toHaveLength(count);
    const edit = json(await callTool("remember", { action: "remove", id: handId }, account, sql, env));
    expect(edit.removed).toBe(true);

    const again = json(await callTool("link_plan_sheet", { url: SHEET_URL, mapping: MAPPING }, account, sql, env));
    expect(again.conflicts.length).toBeGreaterThan(0);
    await sql`DELETE FROM client_memory_entries WHERE org_id=${org}`;
    const fresh = json(await callTool("link_plan_sheet", { url: SHEET_URL, mapping: MAPPING }, account, sql, env));
    const linked = json(await callTool("link_plan_sheet", { url: SHEET_URL, mapping: MAPPING, confirm_token: fresh.confirmToken, reason: "New link" }, account, sql, env));
    linkId = linked.link.id;
    const drop = json(await callTool("unlink_plan_sheet", { id: linkId }, account, sql, env));
    expect(json(await callTool("unlink_plan_sheet", { id: linkId, confirm_token: drop.confirmToken, reason: "Plan ended" }, account, sql, env))).toMatchObject({ unlinked: true, kept: false });
    expect(await lines()).toEqual([]);
    expect((await sql`SELECT action FROM client_journal WHERE org_id=${org} AND action='unlink_plan_sheet'`).length).toBe(2);
  });
});

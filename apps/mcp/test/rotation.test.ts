import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sqlClient } from "./sql-client";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";
import { chooseRetirements, DEFAULT_SETTINGS, type AdFacts } from "../src/rotation/choose";
import { nextRun, rotationTool, sweepRotations, type RotationDeps } from "../src/rotation/tools";
import { ROTATION_SCHEMA_STATEMENTS, resetRotationSchemaCache } from "../src/rotation/schema-sql";

const NOW = Date.parse("2026-11-03T09:00:00Z");
const ad = (id: string, o: Partial<AdFacts> = {}): AdFacts => ({ id, name: `AD_${id}`, status: "PAUSED", effectiveStatus: "PAUSED", createdTime: "2026-08-01T10:00:00+02:00", spend: 0, impressions: 0, clicks: 0, purchases: 0, revenue: 0, ...o });
const set = (ads: AdFacts[]) => ({ id: "s1", name: "FR_PROSPECTING", campaignId: "c1", status: "ACTIVE", ads });

describe("choosing the ads that leave a full ad set", () => {
  it("frees the places asked: rejected first, then paused without delivery, then the weakest paused, never young ads or ads switched on", () => {
    const ads = [
      ...Array.from({ length: 40 }, (_, i) => ad(`live${i}`, { status: "ACTIVE", effectiveStatus: "ACTIVE", spend: 100, impressions: 1000, purchases: 5 })),
      ad("young", { createdTime: "2026-10-30T10:00:00+01:00" }),
      ad("review", { effectiveStatus: "PENDING_REVIEW", createdTime: "2026-01-01T00:00:00Z" }),
      ad("rejected", { effectiveStatus: "DISAPPROVED" }),
      ad("silent_old", { createdTime: "2026-05-01T00:00:00Z" }), ad("silent_new", { createdTime: "2026-09-01T00:00:00Z" }),
      ad("paused_bad", { spend: 200, impressions: 5000, purchases: 1 }), ad("paused_good", { spend: 100, impressions: 5000, purchases: 10 }),
      ad("paused_none", { spend: 50, impressions: 900, purchases: 0 }),
      ad("p1", { spend: 10, impressions: 10, purchases: 1 }), ad("p2", { spend: 12, impressions: 10, purchases: 1 }),
    ];
    const [r] = chooseRetirements([set(ads)], DEFAULT_SETTINGS, NOW);
    expect(r.ads).toBe(50); expect(r.state).toBe("full");
    expect(r.retire.map(x => x.id)).toEqual(["rejected", "silent_old", "silent_new", "paused_none", "paused_bad", "p2", "p1", "paused_good"]);
    expect(r.short).toBe(2);
    expect(r.shortReason).toMatch(/include_active/);
    expect(r.protected).toBe(2);
    expect(r.retire[4].reason).toMatch(/CPA 200/);
    const all = chooseRetirements([set(ads)], { ...DEFAULT_SETTINGS, includeActive: true }, NOW)[0];
    expect(all.retire).toHaveLength(10);
    expect(all.retire.slice(-2).every(x => x.tier === "active")).toBe(true);
  });
  it("leaves an ad set with room alone", () => {
    const [r] = chooseRetirements([set(Array.from({ length: 30 }, (_, i) => ad(`a${i}`)))], DEFAULT_SETTINGS, NOW);
    expect(r).toMatchObject({ state: "ok", retire: [], short: 0, freeAfter: 20 });
  });
  it("prepares the weekly proposal on the team's own weekday and hour", () => {
    expect(new Date(nextRun(1, 8, "Europe/Paris", NOW)).toISOString()).toBe("2026-11-09T07:00:00.000Z");
    expect(new Date(nextRun(2, 11, "Europe/Paris", NOW)).toISOString()).toBe("2026-11-03T10:00:00.000Z");
    expect(new Date(nextRun(2, 9, "Europe/Paris", NOW)).toISOString()).toBe("2026-11-10T08:00:00.000Z");
  });
  it("keeps 0070 identical to the statements the Worker applies", () => {
    const file = readFileSync(join(__dirname, "..", "..", "..", "packages", "db", "drizzle", "0070_ad_rotations.sql"), "utf8");
    const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
    for (const statement of ROTATION_SCHEMA_STATEMENTS) {
      expect(normalize(file)).toContain(normalize(statement) + ";");
      expect(statement).toMatch(/^CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS ad_rotation/);
    }
    expect(file).not.toMatch(/\b(DROP|ALTER|DELETE|UPDATE|TRUNCATE)\b/i);
  });
});

const url = process.env.DATABASE_URL_TEST ?? process.env.ROTATION_DATABASE_URL;
if (url && !/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(url)) throw new Error("Local test database required.");
const db = url ? sqlClient(url) : null;
const sql = db?.sql as unknown as Sql;
afterAll(async () => { await db?.end?.(); });
const org = crypto.randomUUID(), workspace = crypto.randomUUID();
const account = { orgId: org, workspaceId: workspace, clerkUserId: "user_rotation", plan: "enterprise", permission: "write" } as BoundAccount;
const ACT = "act_99000000000000003";
function meta(ads: Record<string, unknown>[]) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const reply = (data: unknown) => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
  const call: RotationDeps["call"] = async (name, args) => {
    calls.push({ name, args });
    if (name === "meta_get_adsets") return reply({ data: [{ id: "s1", name: "GL_PROSPECTING_TEST_EG", status: "ACTIVE", campaign_id: "c1" }, { id: "s2", name: "GL_RETARGETING_TEST_EG", status: "ACTIVE", campaign_id: "c1" }], paging: {} });
    if (name === "meta_get_ads") return reply({ data: args.adSetId ? ads.filter(a => a.adset_id === args.adSetId) : ads, paging: {} });
    if (name === "meta_get_insights") return reply({ data: ads.filter(a => (args.adIds as string[] | undefined)?.includes(String(a.id)) ?? true).map(a => ({ ad_id: a.id, spend: a.spend ?? "0", impressions: a.impressions ?? "0", clicks: "0", actions: a.purchases ? [{ action_type: "omni_purchase", value: String(a.purchases) }] : [] })) });
    if (name === "meta_archive_ad") { const hit = ads.find(a => a.id === args.adId)!; hit.status = "ARCHIVED"; return reply({ applied: true, action: "meta_archive_ad" }); }
    throw new Error(`unexpected ${name}`);
  };
  return { call, calls };
}
const IDS = new Map<string, string>(), N = (name: string) => IDS.get(name) ?? (IDS.set(name, String(120250000000000000n + BigInt(IDS.size))), IDS.get(name)!);
const gl = (name: string, o: Record<string, unknown> = {}) => ({ id: N(name), name: `GL_${name}_TEST_EG`, status: "PAUSED", effective_status: "PAUSED", adset_id: "s1", campaign_id: "c1", created_time: "2026-07-01T10:00:00+0200",
  creative: { id: `cr_${name}`, thumbnail_url: `https://scontent.example/${name}.jpg`, object_story_spec: { page_id: "1", link_data: { message: "New collection Harrington Stores", name: "The essentials", link: "https://www.harringtonstores.co.uk/", image_hash: `h_${name}` } } }, ...o });

describe.skipIf(!db)("ad rotation tools", () => {
  it("proposes, archives only what was approved after keeping its snapshot, and reopens it", async () => {
    resetRotationSchemaCache();
    const ads = [...Array.from({ length: 44 }, (_, i) => gl(`on${i}`, { status: "ACTIVE", effective_status: "ACTIVE", spend: "10", impressions: "100", purchases: 1 })),
      gl("old1", { created_time: "2026-03-01T10:00:00+0100" }), gl("old2"), gl("weak", { spend: "90", impressions: "4000" }), gl("ok", { spend: "10", impressions: "4000", purchases: 4 }), gl("r2", { adset_id: "s2" })];
    const { call, calls } = meta(ads);
    const deps: RotationDeps = { sql, account, call, now: NOW };
    const requestId = crypto.randomUUID();
    const p = await rotationTool("prepare_ad_rotation", { requestId, account_id: ACT, weekly: { weekday: "monday", hour: 8 } }, deps) as any;
    expect(p.totals).toMatchObject({ adSets: 2, full: 0, near: 1, toArchive: 4 });
    const s1 = p.adSets.find((s: any) => s.id === "s1");
    expect(s1.ads).toBe(48);
    expect(s1.retire.map((r: any) => r.id)).toEqual(["old1", "old2", "weak", "ok"].map(N));
    expect(s1.retire[0].thumbnailUrl).toBe("https://scontent.example/old1.jpg");
    expect(p.schedule).toMatchObject({ weekday: "monday", hour: 8, timezone: "Europe/Paris", next_run_at: "2026-11-09T07:00:00.000Z" });
    expect(calls.filter(c => c.name === "meta_archive_ad")).toHaveLength(0);
    const n = calls.length;
    expect((await rotationTool("prepare_ad_rotation", { requestId, account_id: ACT }, deps) as any).rotation_id).toBe(p.rotation_id);
    expect(calls.length).toBe(n);

    await expect(rotationTool("apply_ad_rotation", { rotation_id: p.rotation_id, ad_ids: [N("on1")], confirm: true }, deps)).rejects.toThrow(/not in this proposal/);
    ads.find(a => a.id === N("old2"))!.status = "ACTIVE";
    const done = await rotationTool("apply_ad_rotation", { rotation_id: p.rotation_id, ad_ids: ["old1", "old2", "weak"].map(N), confirm: true }, deps) as any;
    expect(done.results).toEqual([{ adId: N("old1"), state: "archived" }, { adId: N("old2"), state: "skipped", reason: "Switched on since the proposal: kept." }, { adId: N("weak"), state: "archived" }]);
    expect(done.state).toBe("partial");
    expect(calls.filter(c => c.name === "meta_archive_ad").map(c => c.args)).toEqual([
      expect.objectContaining({ adId: N("old1"), adAccountId: ACT, confirm: true }), expect.objectContaining({ adId: N("weak"), adAccountId: ACT, confirm: true })]);

    const back = await rotationTool("get_ad_rotation", { account_id: ACT }, deps) as any;
    expect(back.rotation_id).toBe(p.rotation_id);
    expect(back.archived.map((a: any) => a.adId).sort()).toEqual(["old1", "weak"].map(N).sort());
    const weak = back.archived.find((a: any) => a.adId === N("weak"));
    expect(weak).toMatchObject({ state: "archived", snapshot: { creative: { headline: "The essentials", imageHash: "h_weak", link: "https://www.harringtonstores.co.uk/" } }, metrics: { overPeriod: { spend: 90, purchases: 0 } } });
  });
  it("prepares the weekly proposal when it is due, with read access only, and never archives", async () => {
    const ads = Array.from({ length: 46 }, (_, i) => gl(`w${i}`));
    const { call, calls } = meta(ads);
    await sql`UPDATE ad_rotation_schedules SET next_run_at = ${new Date(NOW - 60_000).toISOString()}::timestamptz WHERE org_id = ${org}`;
    const r = await sweepRotations(sql, async () => ({ sql, account: { ...account, permission: "read" }, call }), NOW);
    expect(r).toEqual({ prepared: 1, failed: 0 });
    expect(calls.some(c => c.name === "meta_archive_ad")).toBe(false);
    const [s] = await sql`SELECT next_run_at, last_rotation_id FROM ad_rotation_schedules WHERE org_id = ${org}` as any[];
    expect(new Date(s.next_run_at).toISOString()).toBe("2026-11-09T07:00:00.000Z");
    const latest = await rotationTool("get_ad_rotation", { account_id: ACT, archived_limit: 0 }, { sql, account, call }) as any;
    expect(latest.rotation_id).toBe(s.last_rotation_id);
    expect(latest.totals.toArchive).toBe(6);
    expect(await sweepRotations(sql, async () => ({ sql, account, call }), NOW)).toEqual({ prepared: 0, failed: 0 });
  });
});

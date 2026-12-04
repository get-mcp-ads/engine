import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sqlClient } from "../sql-client";
import type { Sql } from "../../src/db";
import { sha256Hex } from "../../src/db";
import type { BoundAccount } from "../../src/types";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { canonical, launchStore } from "../../src/launcher/store";
import { launchView } from "../../src/launcher/engine";
import { mediaPlanError, mediaPlanModelText, mediaPlanTool, type PlanDeps } from "../../src/media-plan/tools";
import { mediaPeriod } from "../../src/launcher/media-store";
import { resetMediaPlanSchemaCache } from "../../src/media-plan/schema-sql";
import { recordLaunch } from "../../src/media-plan/store";
import { ref, tiktokPlan } from "../launcher/fixtures";
import { planChoiceRequired } from "../../src/media-plan/governance";
import { templatePlan } from "./fixtures";
import { DEMO_WORKSPACE, demoDocument } from "./demo";

const url = process.env.DATABASE_URL_TEST;
if (url && !/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(url)) throw new Error("Local test database required.");
const db = url ? sqlClient(url) : null;
const sql = db?.sql as unknown as Sql;
const org = crypto.randomUUID(), workspace = crypto.randomUUID(), other = crypto.randomUUID();
const owner = (ws = workspace): BoundAccount => ({ orgId: org, workspaceId: ws, clerkUserId: "user_media_plan", plan: "enterprise", permission: "write" } as BoundAccount);
const calls: string[] = [];
function deps(ws = workspace): PlanDeps {
  const account = owner(ws);
  return {
    sql, account,
    fetchPage: async () => new Response(null, { status: 200 }),
    call: async (name, args) => {
      calls.push(name);
      const store = launchStore(sql, account);
      if (name === "list_accounts") return { structuredContent: { connections: [...new Set(DEMO_WORKSPACE.map(w => w.platform))].map(p => ({ platform: p, accounts: DEMO_WORKSPACE.filter(w => w.platform === p).map(w => ({ id: w.accountId, name: w.accountName, currency: w.currency })) })) } };
      if (name === "prepare_campaign_launch") {
        const plan = planSchema.parse((args as { plan: unknown }).plan) as never;
        validatePlan(plan);
        const requestId = String(args.requestId), hash = await sha256Hex(canonical({ plan }));
        const prior = await store.find(requestId, hash);
        return { structuredContent: launchView(prior ?? await store.create(requestId, hash, plan)) };
      }
      if (name === "publish_campaign_launch") {
        const launch = await store.read(String(args.id));
        if (launch.revision !== args.revision || launch.hash !== args.approvalHash) return { isError: true, structuredContent: { error: { code: "LAUNCH_REVISION_CHANGED", message: "Approval is stale." } } };
        return { structuredContent: launchView(await store.approve(launch)) };
      }
      throw new Error(`unexpected ${name}`);
    },
  };
}
function tiktokAds(ads: number): LaunchPlan {
  const base = tiktokPlan(), [image, campaign, group, ad] = base.targets[0].steps, steps = [image, campaign], creative = (ad.arguments.configuration as any).creatives[0];
  for (let g = 0; g * 50 < ads; g++) {
    const inGroup = Math.min(50, ads - g * 50);
    steps.push({ ...structuredClone(group), id: `group_${g}`, arguments: { ...structuredClone(group.arguments), configuration: { ...(group.arguments.configuration as object), adgroup_name: `US ${g}` } } });
    for (let k = 0; k * 20 < inGroup; k++) steps.push({ ...structuredClone(ad), id: `ads_${g}_${k}`, arguments: { configuration: { adgroup_id: ref(`group_${g}`, "/result/adgroup_id"), creatives: Array.from({ length: Math.min(20, inGroup - k * 20) }, (_, i) => ({ ...structuredClone(creative), ad_name: `Autumn ${g}-${k}-${i}` })) } } });
  }
  return planSchema.parse({ ...base, targets: [{ ...base.targets[0], steps }] }) as LaunchPlan;
}
const run = async (name: string, args: unknown, ws?: string) => { try { return await mediaPlanTool(name, args, deps(ws)) as any; } catch (e) { return mediaPlanError(e) as any; } };

describe.skipIf(!db)("media plan tools with actual PostgreSQL", () => {
  beforeAll(async () => {
    resetMediaPlanSchemaCache();
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Media plan tests','enterprise')`;
    await sql`INSERT INTO workspaces(id,org_id,name) VALUES(${workspace},${org},'Demo'),(${other},${org},'Other client')`;
  });
  afterAll(async () => { await sql`DELETE FROM orgs WHERE id=${org}`; await db!.close(); });

  it("reads a transcribed plan, asks what it cannot decide and keeps it per workspace", async () => {
    const v = await run("import_media_plan", { document: templatePlan(), source: { kind: "xlsx", file_name: "media-plan-template.xlsx" } });
    expect(v.kind).toBe("media_plan");
    expect(v.plan.state).toBe("draft");
    expect(v.summary.counts.lines).toBe(50);
    expect(v.summary.totals.planned).toBeGreaterThan(1_000_000);
    expect(v.questions.filter((q: any) => q.entity.kind === "account").length).toBeGreaterThan(0);
    const blocked = await run("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "validate" }] });
    expect(blocked.error.code).toBe("PLAN_NOT_READY");
    expect((await run("get_media_plan", { plan_id: v.plan.id }, other)).error.code).toBe("PLAN_NOT_FOUND");
    expect((await run("open_media_plan", {}, other)).plans).toEqual([]);
  });

  it("reads an attached file itself in ChatGPT, then checks the transcription against its cells", async () => {
    const bytes = readFileSync(join(__dirname, "..", "fixtures", "media-plan-samples", "media-plan-template.xlsx"));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(bytes)));
    try {
      const files = [{ download_url: "https://files.example/plan", file_id: "file_1", file_name: "media-plan-template.xlsx" }];
      const read = await run("import_media_plan", { files });
      expect(read.kind).toBe("media_plan_file");
      expect(read.file.sheets.map((x: any) => x.name)).toContain("Lines");
      expect(read.cells.find((x: any) => x.sheet === "Lines").rows[1]).toContain("A2=fr-meta-awa-rent-hlv");
      const doc: any = templatePlan(); doc.lines[0].budget.amount = 61000;
      const v = await run("import_media_plan", { files, document: doc });
      expect(v.plan.source).toMatchObject({ kind: "xlsx", file_name: "media-plan-template.xlsx", checkedCells: true });
      expect(v.questions.filter((q: any) => q.id.startsWith("q-cell-")).map((q: any) => q.entity.id)).toEqual([doc.lines[0].id]);
      const q = v.questions.find((x: any) => x.id.startsWith("q-cell-"));
      const fixed = await run("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "answer", question_id: q.id, value: q.options[0].value }] });
      expect(fixed.questions.some((x: any) => x.id === q.id)).toBe(false);
      expect(fixed.lines.find((x: any) => x.id === doc.lines[0].id).budget).toBe(60000);
    } finally { vi.unstubAllGlobals(); }
  });

  it("refuses a transcription that does not match the document, with the fields to fix", async () => {
    const doc: any = templatePlan(); doc.lines[0].budget.amount = "60k";
    const r = await run("import_media_plan", { document: doc });
    expect(r.error.code).toBe("PLAN_INVALID");
    expect(r.error.issues[0].path).toBe("lines.0.budget.amount");
  });

  it("validates, prepares paused proposals once, approves them in one call and follows creation", async () => {
    calls.length = 0;
    let v = await run("import_media_plan", { document: demoDocument(), name: "Halvane FA27" });
    expect(v.accounts.filter((a: any) => a.used && !a.match)).toEqual([]);
    v = await run("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "validate" }] });
    expect(v.plan.state).toBe("validated");
    const planId = v.plan.id;
    const prepared = await run("prepare_media_plan_launch", { plan_id: planId });
    expect(prepared.prepared.proposals).toHaveLength(1);
    expect(prepared.launches).toHaveLength(1);
    expect(prepared.launches[0].status).toBe("draft");
    expect(prepared.progress.planned).toEqual({ campaigns: 4, adSets: 4, ads: 6 });
    expect(prepared.prepared.blocked.map((b: any) => b.campaignKey).sort()).toEqual(["fr-meta-tra-rent-hlv", "fr-tt-vv-bf-hlv"]);
    const again = await run("prepare_media_plan_launch", { plan_id: planId });
    expect(again.prepared.proposals).toEqual([]);
    const l = prepared.launches[0];
    const stale = await run("launch_media_plan", { plan_id: planId, launches: [{ id: l.id, revision: l.revision, approval_hash: "0".repeat(64) }], confirm: true });
    expect(stale.published[0].error).toMatch(/stale/i);
    const launched = await run("launch_media_plan", { plan_id: planId, launches: [{ id: l.id, revision: l.revision, approval_hash: l.approvalHash }], confirm: true });
    expect(launched.published[0].error).toBeUndefined();
    expect(launched.launches[0].approvedAt).toBeTruthy();
    const [row] = await sql`SELECT steps FROM campaign_launches WHERE id=${l.id}`;
    const steps = Object.fromEntries(Object.keys((row as any).steps).map(k => [k, { status: "succeeded", result: { result: { id: "1" } } }]));
    await sql`UPDATE campaign_launches SET steps=${JSON.stringify(steps)}::jsonb WHERE id=${l.id}`;
    const done = await run("get_media_plan", { plan_id: planId });
    expect(done.progress.created).toEqual({ campaigns: 4, adSets: 4, ads: 6 });
    expect(done.lines.filter((x: any) => x.state === "launched").length).toBe(4);
    expect(calls.filter(c => c === "prepare_campaign_launch")).toHaveLength(1);
    const v2 = await run("import_media_plan", { document: demoDocument() });
    const val = await run("update_media_plan", { plan_id: v2.plan.id, revision: v2.plan.revision, operations: [{ op: "validate" }] });
    const p2 = await run("prepare_media_plan_launch", { plan_id: val.plan.id });
    await sql`UPDATE campaign_launches SET cancelled_at=now() WHERE id=${p2.launches[0].id}`;
    const freed = await run("get_media_plan", { plan_id: val.plan.id });
    expect(freed.lines.filter((x: any) => x.state === "ready").map((x: any) => x.id).sort()).toEqual(["fr-meta-awa-rent-hlv", "fr-meta-awa-xmas-hlv", "fr-tt-awa-rent-hlv", "fr-tt-awa-xmas-hlv"]);
    expect(freed.lines.find((x: any) => x.id === "fr-tt-vv-bf-hlv").reasons[0].message).toMatch(/no file/);
    const p3 = await run("prepare_media_plan_launch", { plan_id: val.plan.id });
    expect(p3.prepared.proposals).toHaveLength(1);
    expect(p3.prepared.proposals[0].id).not.toBe(p2.launches[0].id);
    expect(p3.launches.find((x: any) => x.id === p3.prepared.proposals[0].id).status).toBe("draft");
  });

  it("shows the ads and the quota with the proposals, and passes the person's confirmed count to publish", async () => {
    const ws = crypto.randomUUID();
    await sql`INSERT INTO workspaces(id,org_id,name) VALUES(${ws},${org},'Quota')`;
    const published: Record<string, unknown>[] = [], base = deps(ws);
    const counted: PlanDeps = { ...base, call: async (name, args) => { if (name === "publish_campaign_launch") published.push(args); return base.call(name, args); } };
    const tool = async (name: string, args: unknown) => { try { return await mediaPlanTool(name, args, counted) as any; } catch (e) { return mediaPlanError(e) as any; } };
    let v = await tool("import_media_plan", { document: demoDocument() });
    v = await tool("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "validate" }] });
    expect(v.usage).toMatchObject({ ads: 0, largeLaunch: false, estimatedMinutes: 0 });
    const prepared = await tool("prepare_media_plan_launch", { plan_id: v.plan.id });
    const l = prepared.launches[0];
    expect(l.ads).toBe(6);
    const period = await mediaPeriod(sql, owner(ws));
    await sql`INSERT INTO launcher_runs(launch_id,org_id,workspace_id,user_id,revision,plan_hash,period_start,state,reserved_ads,confirmed_ads) SELECT id,org_id,workspace_id,clerk_user_id,revision,plan_hash,${period.start},'complete',0,40 FROM campaign_launches WHERE id=${l.id}`;
    const shown = await tool("get_media_plan", { plan_id: v.plan.id });
    expect(shown.usage).toMatchObject({ ads: 6, monthlyLimit: null, usedThisPeriod: 40, remaining: null, overQuota: false, largeLaunch: false });
    expect(shown.usage.estimatedMinutes).toBeGreaterThan(0);
    expect(JSON.parse(mediaPlanModelText(shown)).launches[0].ads).toBe(6);
    await sql`DELETE FROM launcher_runs WHERE launch_id=${l.id}`;
    await tool("launch_media_plan", { plan_id: v.plan.id, launches: [{ id: l.id, revision: l.revision, approval_hash: l.approvalHash, confirm_ad_count: 6 }], confirm: true });
    expect(published).toEqual([{ id: l.id, revision: l.revision, approvalHash: l.approvalHash, confirm: true, confirmAdCount: 6 }]);
  });

  it("counts an amended proposal's ads once: its run row already holds them", async () => {
    const ws = crypto.randomUUID();
    await sql`INSERT INTO workspaces(id,org_id,name) VALUES(${ws},${org},'Amended')`;
    const pro: PlanDeps = { ...deps(ws), account: { ...owner(ws), plan: "pro" } as BoundAccount };
    const tool = async (name: string, args: unknown) => { try { return await mediaPlanTool(name, args, pro) as any; } catch (e) { return mediaPlanError(e) as any; } };
    let v = await tool("import_media_plan", { document: demoDocument() });
    v = await tool("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "validate" }] });
    const l = (await tool("prepare_media_plan_launch", { plan_id: v.plan.id })).launches[0];
    expect(l.ads).toBe(6);
    const period = await mediaPeriod(sql, owner(ws));
    await sql`INSERT INTO launcher_runs(launch_id,org_id,workspace_id,user_id,revision,plan_hash,period_start,state,reserved_ads,confirmed_ads) SELECT id,org_id,workspace_id,clerk_user_id,revision,plan_hash,${period.start},'blocked',497,0 FROM campaign_launches WHERE id=${l.id}`;
    const shown = await tool("get_media_plan", { plan_id: v.plan.id });
    expect(shown.launches[0].status).toBe("draft");
    expect(shown.usage).toMatchObject({ ads: 6, pendingAds: 0, monthlyLimit: null, usedThisPeriod: 497, remaining: null, overQuota: false });
    await sql`DELETE FROM launcher_runs WHERE launch_id=${l.id}`;
    expect((await tool("get_media_plan", { plan_id: v.plan.id })).usage).toMatchObject({ ads: 6, pendingAds: 6, usedThisPeriod: 0, overQuota: false });
  });

  it("has the total confirmed past 500 ads in one press, even when no proposal is over 500 alone", async () => {
    const ws = crypto.randomUUID();
    await sql`INSERT INTO workspaces(id,org_id,name) VALUES(${ws},${org},'Large launch')`;
    const published: Record<string, unknown>[] = [], base = deps(ws);
    const counted: PlanDeps = { ...base, call: async (name, args) => { if (name === "publish_campaign_launch") published.push(args); return base.call(name, args); } };
    const tool = async (name: string, args: unknown) => { try { return await mediaPlanTool(name, args, counted) as any; } catch (e) { return mediaPlanError(e) as any; } };
    let v = await tool("import_media_plan", { document: demoDocument() });
    v = await tool("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "validate" }] });
    const store = launchStore(sql, owner(ws)), big = [];
    for (const n of [300, 250]) {
      const plan = tiktokAds(n), saved = await store.create(crypto.randomUUID(), await sha256Hex(canonical({ plan })), plan);
      await recordLaunch(sql, owner(ws), { plan_id: v.plan.id, version: v.plan.version, launch_id: saved.id, platform: "tiktok_ads", account_id: "456", line_ids: [], campaign_keys: [], step_lines: {} });
      big.push(saved);
    }
    const launches = big.map(b => ({ id: b.id, revision: b.revision, approval_hash: b.hash }));
    for (const total of [undefined, 549, 300]) {
      const refused = await tool("launch_media_plan", { plan_id: v.plan.id, launches, ...(total ? { confirm_ad_count_total: total } : {}), confirm: true });
      expect(refused.error).toMatchObject({ code: "LARGE_LAUNCH_CONFIRMATION_REQUIRED", ads: 550 });
      expect(refused.error.message).toContain("confirm_ad_count_total: 550");
    }
    expect((await tool("launch_media_plan", { plan_id: v.plan.id, launches: launches.map((l, i) => ({ ...l, confirm_ad_count: [300, 250][i] })), confirm: true })).error.code).toBe("LARGE_LAUNCH_CONFIRMATION_REQUIRED");
    expect(published).toEqual([]);
    expect((await store.read(big[0].id)).approvedAt).toBeNull();
    const ok = await tool("launch_media_plan", { plan_id: v.plan.id, launches, confirm_ad_count_total: 550, confirm: true });
    expect(ok.published.map((x: any) => x.error)).toEqual([undefined, undefined]);
    expect(published).toEqual(big.map(b => ({ id: b.id, revision: b.revision, approvalHash: b.hash, confirm: true })));
  });

  it("asks, ten days later, to start from the plan or to create outside it, until its lines are launched", async () => {
    const ws = crypto.randomUUID();
    await sql`INSERT INTO workspaces(id,org_id,name) VALUES(${ws},${org},'Ten days later')`;
    let v = await run("import_media_plan", { document: demoDocument() }, ws);
    const meta = [{ platform: "meta_ads", accountId: "act_990000000000001" }];
    expect(await planChoiceRequired(sql, owner(ws), meta, "2026-11-09")).toBeNull();
    v = await run("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "validate" }] }, ws);
    const ask = await planChoiceRequired(sql, owner(ws), meta, "2026-11-09");
    expect(ask?.code).toBe("PLAN_CHOICE_REQUIRED");
    expect(ask?.plans[0].lines.map(l => l.id)).toContain("fr-meta-awa-rent-hlv");
    expect(await planChoiceRequired(sql, owner(ws), [{ platform: "meta_ads", accountId: "act_1" }], "2026-11-09")).toBeNull();
    expect(await planChoiceRequired(sql, owner(ws), meta, "2028-01-15")).toBeNull();
    await run("prepare_media_plan_launch", { plan_id: v.plan.id }, ws);
    const left = await planChoiceRequired(sql, owner(ws), meta, "2026-11-09");
    expect(left?.plans[0].lines.map(l => l.id) ?? []).not.toContain("fr-meta-awa-rent-hlv");
  });

  it("keeps the media bound to a creative when the agency sends a new file, unless its link changed", async () => {
    let v = await run("import_media_plan", { document: demoDocument() });
    v = await run("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "validate" }] });
    const next = demoDocument(), [moved, ...rest] = next.creatives.filter(c => c.files?.length && (c.source as any).url);
    for (const c of next.creatives) delete c.files;
    (moved.source as any).url = "https://drive.google.com/file/d/1MovedToAnotherFileAbc/view";
    const again = await run("import_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, document: next });
    expect(again.plan.version).toBe(2);
    const [row] = await sql`SELECT document FROM media_plan_versions WHERE plan_id=${v.plan.id} AND version=2`;
    const saved = (row as any).document.creatives as { id: string; files?: unknown[] }[];
    expect(saved.find(c => c.id === moved.id)!.files ?? []).toEqual([]);
    expect(rest.length).toBeGreaterThan(1);
    for (const c of rest) expect(saved.find(x => x.id === c.id)!.files, c.id).toEqual(demoDocument().creatives.find(x => x.id === c.id)!.files);
    const back = demoDocument();
    for (const c of back.creatives) delete c.files;
    const third = await run("import_media_plan", { plan_id: v.plan.id, revision: again.plan.revision, document: back });
    const [row3] = await sql`SELECT document FROM media_plan_versions WHERE plan_id=${v.plan.id} AND version=${third.plan.version}`;
    expect((row3 as any).document.creatives.find((c: any) => c.id === moved.id).files).toEqual(demoDocument().creatives.find(x => x.id === moved.id)!.files);
  });

  it("copies the files at the creatives' links itself and binds them once copied: their lines wait, never refused", async () => {
    const lot = "44444444-4444-4444-8444-444444444444", state = { copied: false }, seen: string[] = [];
    const base = deps();
    const copying: PlanDeps = { ...base, call: async (name, args) => {
      if (name === "import_launcher_media_from_link") { seen.push(String((args.links as string[])[0])); return { structuredContent: { status: "importing", import: { id: lot } } }; }
      if (name === "get_launcher_media_import") return { structuredContent: { import: { id: lot }, files: [{ id: "55555555-5555-4555-8555-555555555555", name: "GMA_Hero_9x16.mp4", mime_type: "video/mp4", byte_length: 8_000_000, state: state.copied ? "ready" : "importing", expires_at: "2026-11-02T20:00:00.000Z" }] } };
      return base.call(name, args);
    } };
    const doc = demoDocument(), linked = doc.creatives.filter(c => c.format === "video" && c.source.kind === "link");
    expect(linked.length).toBeGreaterThan(0);
    for (const c of linked) c.files = c.files!.filter(f => f.role === "cover");
    let v = await mediaPlanTool("import_media_plan", { document: doc }, copying) as any;
    const unbound = doc.creatives.filter(c => c.source.kind === "link" && !(c.files ?? []).some(f => f.role === "main"));
    expect(seen.sort()).toEqual([...new Set(unbound.map(c => (c.source as { url: string }).url))].sort());
    expect(v.media).toMatchObject({ state: "copying", copying: unbound.length });
    const waiting = v.lines.filter((l: any) => l.reasons.some((r: any) => r.code === "MEDIA_COPYING"));
    expect(waiting.length).toBeGreaterThan(0);
    const missing = v.lines.flatMap((l: any) => l.reasons.filter((r: any) => r.code === "MEDIA_MISSING").map((r: any) => r.message));
    for (const c of unbound) expect(missing.some((m: string) => m.startsWith(`${c.name}:`)), c.name).toBe(false);
    expect(v.nextAction).toMatch(/copying .* Do not import or bind these files yourself/);
    state.copied = true;
    v = await mediaPlanTool("get_media_plan", { plan_id: v.plan.id }, copying) as any;
    expect(v.media).toMatchObject({ state: "ready", copying: 0 });
    expect(v.lines.flatMap((l: any) => l.reasons.map((r: any) => r.code))).not.toContain("MEDIA_COPYING");
    const [row] = await sql`SELECT document FROM media_plan_versions WHERE plan_id=${v.plan.id}`;
    expect((row as any).document.creatives.filter((c: any) => c.source.importId === lot).every((c: any) => !(c.files ?? []).some((f: any) => f.role === "main"))).toBe(true);
  });

  it("binds accounts and identities without a new version, and opens a draft for a change of intent", async () => {
    let v = await run("import_media_plan", { document: demoDocument() });
    v = await run("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "validate" }] });
    const bound = await run("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "set_identity", brand_id: "hlv", platform: "meta_ads", account_ref: "meta-fr-hlv", page_id: "9900000000000101" }] });
    expect(bound.plan.state).toBe("validated");
    expect(bound.plan.version).toBe(1);
    expect(bound.plan.revision).toBe(v.plan.revision + 1);
    expect((await run("update_media_plan", { plan_id: v.plan.id, revision: v.plan.revision, operations: [{ op: "validate" }] })).error.code).toBe("PLAN_CHANGED");
    const edited = await run("update_media_plan", { plan_id: v.plan.id, revision: bound.plan.revision, operations: [{ op: "set_line", line_id: "fr-meta-awa-rent-hlv", budget: { amount: 7 } }] });
    expect(edited.plan.state).toBe("draft");
    expect(edited.plan.version).toBe(2);
    expect((await run("prepare_media_plan_launch", { plan_id: v.plan.id })).error.code).toBe("PLAN_NOT_VALIDATED");
    const wrong = await run("update_media_plan", { plan_id: v.plan.id, revision: edited.plan.revision, operations: [{ op: "set_account", account_ref: "meta-fr-hlv", account_id: "act_999" }] });
    expect(wrong.error.code).toBe("ACCOUNT_NOT_IN_WORKSPACE");
  });
});

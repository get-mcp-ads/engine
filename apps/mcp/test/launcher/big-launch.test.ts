import { describe, expect, it, vi } from "vitest";
import { launchView, type ExecuteTool } from "../../src/launcher/engine";
import { validatePlan } from "../../src/launcher/policy";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { launchAdCount } from "../../src/launcher/ad-count";
import { launcherError } from "../../src/launcher/errors";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { HOST_TOOL_BUDGET, listTools, withinHostBudget } from "../../src/gateway";
import { PLATFORM_SPECS } from "../../src/registry";
import type { Sql } from "../../src/db";
import type { BoundAccount } from "../../src/types";
import { googlePlan, memoryStore, metaPlan, ref, tiktokPlan } from "./fixtures";

const env = { LAUNCHER_TEST_ACCOUNTS: JSON.stringify({ meta_ads: ["123"], tiktok_ads: ["456"], google_ads: ["1234567890"] }) };
const accessible = vi.fn(async () => {});
const output = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
const native = vi.fn<ExecuteTool>(async (_name, args) => output({ applied: !args.confirm ? false : true, parameters: args }));
const account = (plan: BoundAccount["plan"] = "enterprise"): BoundAccount => ({ orgId: "org", clerkUserId: "user", plan, orgCreatedAt: "2026-01-01", dev: true });

function tiktokAds(groups: number[], perStep = 20): LaunchPlan {
  const base = tiktokPlan(), [image, campaign, group, ad] = base.targets[0].steps, steps = [image, campaign];
  const creative = (ad.arguments.configuration as any).creatives[0];
  groups.forEach((n, g) => {
    steps.push({ ...structuredClone(group), id: `group_${g}`, label: `Ad group ${g}`, arguments: { ...structuredClone(group.arguments), configuration: { ...(group.arguments.configuration as object), adgroup_name: `US ${g}` } } });
    for (let k = 0; k * perStep < n; k++) {
      const creatives = Array.from({ length: Math.min(perStep, n - k * perStep) }, (_, i) => ({ ...structuredClone(creative), ad_name: `Autumn ${g}-${k * perStep + i}` }));
      steps.push({ ...structuredClone(ad), id: `ads_${g}_${k}`, label: `${creatives.length} ads in US ${g}`, arguments: { configuration: { adgroup_id: ref(`group_${g}`, "/result/adgroup_id"), creatives } } });
    }
  });
  return planSchema.parse({ ...base, targets: [{ ...base.targets[0], steps }] }) as LaunchPlan;
}
function metaAds(ads: number, copies = 0, adSets = 1): LaunchPlan {
  const plan = metaPlan(), steps = plan.targets[0].steps.filter(s => s.phase === "build" && s.id !== "ad"), group = steps.find(s => s.id === "group")!;
  for (let i = 1; i < adSets; i++) steps.push({ ...structuredClone(group), id: `group_${i}`, arguments: { ...structuredClone(group.arguments), name: `France ${i}` } });
  for (let i = 0; i < ads; i++) steps.push(i < copies
    ? { id: `copy_${i}`, label: `Copy ad ${i}`, tool: "meta_copy_ad", phase: "build", arguments: { adId: String(9000 + i), adSetId: ref("group"), keepName: true } }
    : { id: `ad_${i}`, label: `Ad ${i}`, tool: "meta_create_ad", phase: "build", arguments: { adSetId: ref("group"), creativeId: ref("creative"), name: `Autumn ${i}` } });
  return { ...plan, activate: false, targets: [{ ...plan.targets[0], steps }] };
}

describe("ads the Launcher counts against the monthly quota", () => {
  it("counts each copied Meta ad and each ChatGPT Ads ad", () => {
    const meta = metaAds(5, 3);
    expect(launchAdCount({ plan: meta } as never)).toBe(5);
    const openai = { plan: { targets: [{ id: "openai", platform: "openai_ads", steps: [
      { id: "group", tool: "openai_ads_create_ad_group", phase: "build", arguments: {} },
      { id: "a", tool: "openai_ads_create_ad", phase: "build", arguments: {} }, { id: "b", tool: "openai_ads_create_ad", phase: "build", arguments: {} },
    ] }] } };
    expect(launchAdCount(openai as never)).toBe(2);
  });
});

describe("platform structure limits, before approval", () => {
  it("refuses a Meta ad set over 50 new ads, copies included, naming the ad set", () => {
    expect(() => validatePlan(metaAds(51))).toThrow(/Meta ad set "France" gets 51 new ads.*at most 50/);
    expect(() => validatePlan(metaAds(51, 21))).toThrow(/"France" gets 51/);
    expect(() => validatePlan(metaAds(50))).not.toThrow();
  });
  it("refuses a Meta campaign over 200 new ad sets", () => {
    expect(() => validatePlan(metaAds(1, 0, 201))).toThrow(/Meta campaign "Autumn" gets 201 new ad sets.*at most 200/);
  });
  it("refuses a TikTok call over 20 creatives and an ad group over 50 ads across steps", () => {
    expect(() => validatePlan(tiktokAds([21], 21))).toThrow(/"21 ads in US 0" sends 21 ads in one call; TikTok creates at most 20/);
    expect(() => validatePlan(tiktokAds([51], 17))).toThrow(/TikTok ad group "US 0" gets 51 new ads.*at most 50/);
    expect(() => validatePlan(tiktokAds([50, 50]))).not.toThrow();
  });
  it("refuses an Upgraded Smart+ ad group over 30 ads", () => {
    const plan = tiktokPlan(), [, campaign] = plan.targets[0].steps;
    const steps = [campaign, { id: "smart_group", label: "Smart+ group", tool: "tiktok_create_smart_plus_adgroup", phase: "build" as const, arguments: { configuration: { campaign_id: ref("campaign", "/result/campaign_id"), adgroup_name: "Smart US" } } },
      ...Array.from({ length: 31 }, (_, i) => ({ id: `smart_ad_${i}`, label: `Smart+ ad ${i}`, tool: "tiktok_create_smart_plus_ad", phase: "build" as const, arguments: { configuration: { adgroup_id: ref("smart_group", "/result/adgroup_id"), ad_name: `Smart ${i}` } } }))];
    expect(() => validatePlan({ ...plan, targets: [{ ...plan.targets[0], steps }] })).toThrow(/TikTok Smart\+ ad group "Smart US" gets 31 new ads.*at most 30/);
  });
  it("refuses a Microsoft Advertising ad group over 100 ads", () => {
    const steps = [{ id: "group", label: "Search group", tool: "bing_create_ad_group", phase: "build" as const, arguments: { campaignId: "77", campaignType: "Search", data: { Name: "Brand FR" } } },
      ...Array.from({ length: 101 }, (_, i) => ({ id: `ad_${i}`, label: `Ad ${i}`, tool: "bing_create_ad", phase: "build" as const, arguments: { campaignId: "77", campaignType: "Search", adGroupId: ref("group"), data: {} } }))];
    const plan = { ...metaPlan(), activate: false, targets: [{ id: "bing", platform: "bing_ads" as const, accountId: "1", currency: "EUR", formats: ["text" as const], steps }] };
    expect(() => validatePlan(plan)).toThrow(/Microsoft Advertising ad group "Brand FR" gets 101 new ads.*at most 100/);
  });
  it("notes, without refusing, more than 3 responsive search ads in one Google ad group", async () => {
    const rsa = (plan: LaunchPlan, n: number) => {
      const ops = plan.targets[0].steps[0].arguments.operations as any[], group = ops.find(o => o.kind === "adGroupOperation").create.resourceName;
      for (let i = 0; i < n; i++) ops.push({ kind: "adGroupAdOperation", create: { adGroup: group, ad: { finalUrls: ["https://example.com"], responsiveSearchAd: { headlines: [{ text: `H${i}` }], descriptions: [{ text: "D" }] } } } });
      return plan;
    };
    const four = launchView((await memoryStore(rsa(googlePlan(), 4))).launch).notes;
    expect(four.filter(n => n.includes("only 3 can be enabled at once"))).toEqual([expect.stringMatching(/^google: 4 responsive search ads in ad group Autumn/)]);
    expect(launchView((await memoryStore(rsa(googlePlan(), 3))).launch).notes.join(" ")).not.toContain("enabled at once");
  });
});

describe("the quota shown before approval", () => {
  it("adds usage to prepare, open and revise, from the organisation's reserved and created ads", async () => {
    const { store } = await memoryStore(tiktokPlan());
    const usage = vi.fn(async () => ({ used: 480, reserved: false }));
    const deps = { store, env, account: account("pro"), accessible, call: native, usage };
    const prepared: any = await launcherWorkspace("prepare_campaign_launch", { requestId: crypto.randomUUID(), plan: tiktokAds([40]) }, deps);
    expect(prepared.usage).toMatchObject({ ads: 40, pendingAds: 40, monthlyLimit: null, usedThisPeriod: 480, remaining: null, overQuota: false, largeLaunch: false });
    expect(Number.isInteger(prepared.usage.estimatedMinutes) && prepared.usage.estimatedMinutes > 0).toBe(true);
    const opened: any = await launcherWorkspace("open_campaign_launch", { id: prepared.id }, deps);
    expect(opened.usage).toEqual(prepared.usage);
    const { usage: _u, ...view } = opened;
    expect(view).toEqual(launchView(await store.read(prepared.id)));
    const revised: any = await launcherWorkspace("revise_campaign_launch", { id: prepared.id, revision: prepared.revision, approvalHash: prepared.approvalHash, plan: tiktokAds([10]) }, deps);
    expect(revised.usage).toMatchObject({ ads: 10, remaining: null, overQuota: false });
  });
  it("adds usage to the activation, destination and duplicate results the card redraws from", async () => {
    const { store, launch } = await memoryStore(tiktokPlan());
    const deps = { store, env, account: account("pro"), accessible, call: native, usage: vi.fn(async () => ({ used: 498, reserved: false })) };
    const activated: any = await launcherWorkspace("set_campaign_launch_activation", { id: launch.id, revision: launch.revision, approvalHash: launch.hash, activate: false }, deps);
    expect(activated.usage).toMatchObject({ ads: 1, pendingAds: 1, remaining: null, overQuota: false });
    const meta = await memoryStore(metaAds(3));
    const destination: any = await launcherWorkspace("set_campaign_launch_destination", { id: meta.launch.id, revision: meta.launch.revision, approvalHash: meta.launch.hash, targetId: "meta", destination: "web" }, { ...deps, store: meta.store });
    expect(destination.usage).toMatchObject({ ads: 3, remaining: null, overQuota: false });
    const duplicated: any = await launcherWorkspace("duplicate_campaign_launch", { id: launch.id, requestId: crypto.randomUUID(), title: "Autumn copy" }, deps);
    expect(duplicated.id).not.toBe(launch.id);
    expect(duplicated.usage).toMatchObject({ ads: 1, remaining: null, overQuota: false });
    expect(deps.usage.mock.calls.map(([l]) => (l as { id: string }).id)).toEqual([launch.id, meta.launch.id, duplicated.id]);
  });
  it("counts an amended revision's ads once: its run row already holds them, and approving it again reserves nothing", async () => {
    const plan = tiktokAds(Array(6).fill(50)), { store, launch, records } = await memoryStore(plan);
    expect(launchAdCount(launch)).toBe(300);
    await store.approve(launch);
    records.get(launch.id)!.steps["tiktok/ads_0_0"] = { status: "blocked", error: "TikTok refused this call: nothing was created." };
    const approved = await store.read(launch.id);
    const usage = vi.fn(async () => ({ used: 300, reserved: true }));
    const deps = { store, env, account: account("pro"), accessible, call: native, usage };
    const amended: any = await launcherWorkspace("revise_campaign_launch", { id: approved.id, revision: approved.revision, approvalHash: approved.hash, plan }, deps);
    expect(amended.approvedAt).toBeNull();
    expect(amended.usage).toMatchObject({ ads: 300, pendingAds: 0, usedThisPeriod: 300, remaining: null, overQuota: false, largeLaunch: false });
    expect(((await launcherWorkspace("open_campaign_launch", { id: amended.id }, deps)) as any).usage.overQuota).toBe(false);
    usage.mockResolvedValue({ used: 300, reserved: false });
    expect(((await launcherWorkspace("open_campaign_launch", { id: amended.id }, deps)) as any).usage).toMatchObject({ pendingAds: 300, overQuota: false });
  });
  it("leaves usage out when the allowance cannot be read, and reports no limit on Enterprise", async () => {
    const { store, launch } = await memoryStore(tiktokPlan());
    const failing: any = await launcherWorkspace("open_campaign_launch", { id: launch.id }, { store, env, account: account(), accessible, call: native, usage: async () => { throw new Error("database unavailable"); } });
    expect(failing).not.toHaveProperty("usage");
    expect(failing.id).toBe(launch.id);
    const unlimited: any = await launcherWorkspace("open_campaign_launch", { id: launch.id }, { store, env, account: account(), accessible, call: native, usage: async () => ({ used: 12_000, reserved: false }) });
    expect(unlimited.usage).toMatchObject({ ads: 1, monthlyLimit: null, usedThisPeriod: 12_000, remaining: null, overQuota: false });
  });
});

describe("publishing more than 500 ads", () => {
  const publish = async (plan: LaunchPlan, confirmAdCount?: number) => {
    const { store, launch } = await memoryStore(plan), reserve = vi.fn(async () => {}), enqueue = vi.fn(async () => {});
    const deps = { store, env, account: account(), accessible, call: native, reserve, enqueue };
    const result = await launcherWorkspace("publish_campaign_launch", { id: launch.id, revision: launch.revision, approvalHash: launch.hash, confirm: true, ...(confirmAdCount === undefined ? {} : { confirmAdCount }) }, deps).then(r => r as any, e => e as Error);
    return { result, reserve, enqueue, saved: await store.read(launch.id) };
  };
  it("refuses without the exact count, before any reservation or approval", async () => {
    const big = tiktokAds(Array(13).fill(40));
    expect(launchAdCount({ plan: big } as never)).toBe(520);
    for (const count of [undefined, 519, 500]) {
      const { result, reserve, enqueue, saved } = await publish(big, count);
      expect(result).toBeInstanceOf(Error);
      expect((result as Error).message).toBe("This launch creates 520 ads. Ask the person to confirm the exact number (in the Launcher card or in chat), then publish with confirmAdCount: 520.");
      expect(launcherError(result, account(), env as never).structuredContent.error.code).toBe("LARGE_LAUNCH_CONFIRMATION_REQUIRED");
      expect(reserve).not.toHaveBeenCalled(); expect(enqueue).not.toHaveBeenCalled(); expect(saved.approvedAt).toBeNull();
    }
    const { result, reserve, saved } = await publish(big, 520);
    expect(result).not.toBeInstanceOf(Error);
    expect(reserve).toHaveBeenCalledTimes(1); expect(saved.approvedAt).toBeTruthy();
  });
  it("changes nothing up to 500 ads", async () => {
    const { result, reserve, saved } = await publish(tiktokAds(Array(10).fill(50)));
    expect(result).not.toBeInstanceOf(Error);
    expect(reserve).toHaveBeenCalledTimes(1); expect(saved.approvedAt).toBeTruthy();
  });
  it("keeps confirmAdCount out of the Codex catalogue, which must not change", async () => {
    const sql = vi.fn(async () => Object.keys(PLATFORM_SPECS).map(platform => ({ platform, account_ids: ["123"], metadata: null }))) as unknown as Sql;
    const flags = { ADS_BING_MCP_ENABLED: "true", ADS_REDDIT_MCP_ENABLED: "true", ADS_AMAZON_MCP_ENABLED: "true", ADS_OPENAI_ENABLED: "true", ADS_OPENAI_WRITES_ENABLED: "true", ADS_OPENAI_ACTIVATION_ENABLED: "true" };
    const complete = await listTools(sql, account(), undefined, flags as never, { catalog: "complete" });
    expect(complete.find(t => t.name === "publish_campaign_launch")?.inputSchema).toHaveProperty("properties.confirmAdCount");
    const codex = withinHostBudget(complete, HOST_TOOL_BUDGET).find(t => t.name === "publish_campaign_launch");
    expect(codex?.inputSchema).toHaveProperty("properties.approvalHash");
    expect(codex?.inputSchema).not.toHaveProperty("properties.confirmAdCount");
  });
});

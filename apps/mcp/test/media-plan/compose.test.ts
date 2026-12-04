import { describe, expect, it } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { boundFr, facts, templatePlan } from "./fixtures";
import type { ResolvedAccount } from "../../src/media-plan/compose";

describe("media plan composition", () => {
  it("writes Launcher proposals that pass the Launcher's own validation", () => {
    const { doc, accounts, providerFacts } = boundFr();
    const t = translate(doc, providerFacts);
    const c = compose(doc, t.campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: "Halvane FA27" });
    expect(c.proposals.length).toBe(1);
    const p = c.proposals[0];
    console.log("proposal", p.campaigns, "campaigns", p.adSets, "ad sets", p.ads, "ads;", p.plan.targets.map(x => `${x.platform}:${x.steps.length} steps`).join(", "), "blocked:", c.blocked.map(b => `${b.campaignKey}[${b.issues.map(i => i.code).join(",")}]`).join(" "));
    const parsed = planSchema.parse(p.plan);
    expect(() => validatePlan(parsed as never)).not.toThrow();
  });
});

describe("several accounts in one proposal", () => {
  const everyAccount = () => {
    const doc = templatePlan();
    const accounts: ResolvedAccount[] = doc.accounts.filter(a => ["meta_ads", "tiktok_ads"].includes(a.platform)).map(a => ({ accountRef: a.id, platform: a.platform, accountId: a.accountId!, currency: facts.find(f => f.accountRef === a.id)!.currency! }));
    for (const c of doc.creatives) c.files = accounts.flatMap(a => a.platform === "meta_ads"
      ? c.format === "video"
        ? [{ role: "main" as const, kind: "video" as const, mimeType: "video/mp4", native: { platform: a.platform, accountId: a.accountId, id: "1234567890123456" } }, { role: "cover" as const, kind: "image" as const, mimeType: "image/jpeg", native: { platform: a.platform, accountId: a.accountId, id: "e8175bb383f204478e746203a02fd72d" } }]
        : [{ role: "main" as const, kind: "image" as const, mimeType: "image/jpeg", native: { platform: a.platform, accountId: a.accountId, id: "662ef11563090c6e67db77af837c3717" } }]
      : c.format === "video"
        ? [{ role: "main" as const, kind: "video" as const, mimeType: "video/mp4", native: { platform: a.platform, accountId: a.accountId, id: "v10033g50000dbi5ngvog65vblcm5oa0" } }, { role: "cover" as const, kind: "image" as const, mimeType: "image/jpeg", native: { platform: a.platform, accountId: a.accountId, id: "ad-site-i18n-sg/202610305d0d7b2a0b0a4b6f8e4a0c1d" } }]
        : []);
    return { doc, accounts, c: compose(doc, translate(doc, facts).campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: "Halvane FA27" }) };
  };
  it("prepares proposals the Launcher accepts when several accounts of one platform share a currency", () => {
    const { c } = everyAccount();
    const crowded = c.proposals.filter(p => new Set(p.plan.targets.map(t => t.platform)).size < p.plan.targets.length);
    expect(crowded.length).toBeGreaterThan(0);
    for (const p of c.proposals) {
      expect(() => validatePlan(planSchema.parse(p.plan) as never)).not.toThrow();
      expect(new Set(p.plan.creativeGroups!.map(g => g.id)).size).toBe(p.plan.creativeGroups!.length);
      for (const t of p.plan.targets) for (const a of p.plan.assets.filter(a => a.native && JSON.stringify(t.steps).includes(`"${a.id}"`))) expect(a.native!.accountId).toBe(t.accountId);
    }
  });
  it("never drops a campaign: each is prepared or blocked with its reason", () => {
    const { c } = everyAccount();
    const keys = [...c.proposals.flatMap(p => p.campaignKeys), ...c.blocked.map(b => b.campaignKey)];
    expect(new Set(keys).size).toBe(keys.length);
    expect(c.blocked.every(b => b.issues.length > 0)).toBe(true);
  });
});

describe("TikTok ad groups in the composition", () => {
  const withAds = (n: number) => {
    const { doc, accounts, providerFacts } = boundFr();
    const campaign = translate(doc, providerFacts).campaigns.find(c => c.campaignKey === "fr-tt-awa-rent-hlv")!;
    const ad = campaign.adSets[0].ads[0];
    campaign.adSets[0].ads = Array.from({ length: n }, (_, i) => ({ ...ad, name: `${ad.name}_${i + 1}` }));
    return compose(doc, [campaign], accounts.filter(a => a.platform === "tiktok_ads"), { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: "Halvane FA27" });
  };
  it("splits 45 ads into creation steps of 20, 20 and 5 that the Launcher accepts", () => {
    const c = withAds(45);
    expect(c.blocked).toEqual([]);
    const p = c.proposals[0], target = p.plan.targets[0];
    const ads = target.steps.filter(s => s.tool === "tiktok_create_ads");
    expect(ads.map(s => [s.id, (s.arguments as any).configuration.creatives.length])).toEqual([["c0s0ads", 20], ["c0s0ads2", 20], ["c0s0ads3", 5]]);
    expect(ads.every(s => JSON.stringify((s.arguments as any).configuration.adgroup_id) === JSON.stringify({ $ref: "c0s0#/result/adgroup_id", sample: "1" }))).toBe(true);
    expect(ads.flatMap(s => (s.arguments as any).configuration.creatives.map((x: any) => x.ad_name))).toEqual(Array.from({ length: 45 }, (_, i) => expect.stringMatching(new RegExp(`_${i + 1}$`))));
    expect(p.ads).toBe(45);
    const names = p.plan.requirements!.fields!.filter(f => f.path.endsWith("/ad_name"));
    expect(names.map(f => `${f.stepId}${f.path}`)).toEqual(ads.flatMap(s => (s.arguments as any).configuration.creatives.map((_: unknown, i: number) => `${s.id}/configuration/creatives/${i}/ad_name`)));
    for (const f of names) expect((ads.find(s => s.id === f.stepId)!.arguments as any).configuration.creatives[Number(f.path.split("/")[3])].ad_name).toBe(f.value);
    expect(p.plan.creativeGroups!.flatMap(g => g.uses.map(u => `${u.stepId}${u.path}`))).toEqual(names.map(f => `${f.stepId}${f.path.replace(/\/ad_name$/, "")}`));
    expect(p.plan.creativeGroups).toHaveLength(1);
    expect(Object.keys(p.plan.provenance!).filter(k => k.endsWith("/ad_text"))).toEqual(ads.flatMap(s => (s.arguments as any).configuration.creatives.map((_: unknown, i: number) => `${target.id}/${s.id}/configuration/creatives/${i}/ad_text`)));
    expect(Object.entries(p.plan.provenance!).filter(([k]) => k.endsWith("/ad_text")).every(([, v]) => v.source === "user")).toBe(true);
    expect(Object.keys(p.stepLines).filter(k => k.includes("ads"))).toEqual(ads.map(s => `${target.id}/${s.id}`));
    expect(() => validatePlan(planSchema.parse(p.plan) as never)).not.toThrow();
  });
  it("keeps a single creation step for 20 ads", () => {
    const ads = withAds(20).proposals[0].plan.targets[0].steps.filter(s => s.tool === "tiktok_create_ads");
    expect(ads.map(s => s.id)).toEqual(["c0s0ads"]);
  });
  it("refuses an ad group of more than 50 ads before composing it", () => {
    const c = withAds(51);
    expect(c.proposals).toEqual([]);
    expect(c.blocked).toEqual([{ campaignKey: "fr-tt-awa-rent-hlv", lineIds: ["fr-tt-awa-rent-hlv"], issues: [expect.objectContaining({ code: "TIKTOK_ADGROUP_TOO_MANY_ADS", blocking: true, lineId: "fr-tt-awa-rent-hlv", message: expect.stringContaining("51 ads, and a TikTok ad group holds at most 50") })] }]);
    expect(withAds(50).blocked).toEqual([]);
  });
});

describe("Meta campaigns in the composition", () => {
  const withAdSets = (n: number) => {
    const { doc, accounts, providerFacts } = boundFr();
    const campaigns = translate(doc, providerFacts).campaigns.filter(c => ["fr-meta-awa-rent-hlv", "fr-meta-awa-xmas-hlv", "fr-tt-awa-rent-hlv"].includes(c.campaignKey));
    const big = campaigns.find(c => c.campaignKey === "fr-meta-awa-rent-hlv")!, set = big.adSets[0];
    big.adSets = Array.from({ length: n }, (_, i) => ({ ...set, name: `${set.name} ${i + 1}` }));
    return compose(doc, campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: "Halvane FA27" });
  };
  it("refuses a campaign of more than 200 ad sets on its lines, and prepares the other campaigns of its currency", () => {
    const c = withAdSets(201);
    expect(c.blocked).toEqual([{ campaignKey: "fr-meta-awa-rent-hlv", lineIds: ["fr-meta-awa-rent-hlv"], issues: [expect.objectContaining({ code: "META_CAMPAIGN_TOO_MANY_ADSETS", blocking: true, lineId: "fr-meta-awa-rent-hlv", message: expect.stringContaining("201 ad sets, and a Meta campaign holds at most 200") })] }]);
    expect(c.proposals.map(p => p.campaignKeys.sort())).toEqual([["fr-meta-awa-xmas-hlv", "fr-tt-awa-rent-hlv"]]);
    expect(() => validatePlan(planSchema.parse(c.proposals[0].plan) as never)).not.toThrow();
  });
  it("prepares a campaign of 200 ad sets", () => {
    const c = withAdSets(200);
    expect(c.blocked).toEqual([]);
    expect(c.proposals.flatMap(p => p.campaignKeys)).toContain("fr-meta-awa-rent-hlv");
    for (const p of c.proposals) expect(() => validatePlan(planSchema.parse(p.plan) as never)).not.toThrow();
  });
  it("keeps every proposal within the Launcher's bounds on groups and values, whatever the number of ads", () => {
    const { doc, accounts, providerFacts } = boundFr();
    const campaigns = translate(doc, providerFacts).campaigns.filter(c => ["fr-meta-awa-rent-hlv", "fr-meta-awa-xmas-hlv", "fr-tt-awa-rent-hlv"].includes(c.campaignKey));
    const big = campaigns.find(c => c.campaignKey === "fr-meta-awa-rent-hlv")!, set = big.adSets[0], ad = set.ads[0];
    big.adSets = Array.from({ length: 150 }, (_, i) => ({ ...set, name: `${set.name} ${i + 1}`, ads: [1, 2, 3].map(n => ({ ...ad, name: `${ad.name} ${i + 1}.${n}` })) }));
    const c = compose(doc, campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: "Halvane FA27" });
    expect(c.blocked).toEqual([]);
    const p = c.proposals.find(p => p.campaignKeys.includes("fr-meta-awa-rent-hlv"))!;
    expect(p.ads).toBeGreaterThanOrEqual(450);
    for (const q of c.proposals) {
      expect(() => validatePlan(planSchema.parse(q.plan) as never)).not.toThrow();
      expect(q.plan.creativeGroups!.length).toBeLessThanOrEqual(200);
      expect(q.plan.creativeGroups!.every(g => g.uses.length <= 200)).toBe(true);
      expect(q.plan.requirements!.fields!.length).toBeLessThanOrEqual(1000);
    }
    const uses = p.plan.creativeGroups!.flatMap(g => g.uses.map(u => `${u.targetId}/${u.stepId}${u.path ?? ""}`));
    expect(new Set(uses).size).toBe(uses.length);
  });
  it("blocks by name a campaign too large for one launch, and still prepares the others", () => {
    const { doc, accounts, providerFacts } = boundFr();
    const campaigns = translate(doc, providerFacts).campaigns.filter(c => ["fr-meta-awa-rent-hlv", "fr-meta-awa-xmas-hlv", "fr-tt-awa-rent-hlv"].includes(c.campaignKey));
    const big = campaigns.find(c => c.campaignKey === "fr-meta-awa-rent-hlv")!, set = big.adSets[0], ad = set.ads[0];
    big.adSets = Array.from({ length: 200 }, (_, i) => ({ ...set, name: `${set.name} ${i + 1}`, ads: [1, 2, 3].map(n => ({ ...ad, name: `${ad.name} ${i + 1}.${n}` })) }));
    const c = compose(doc, campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: "Halvane FA27" });
    expect(c.blocked).toEqual([{ campaignKey: "fr-meta-awa-rent-hlv", lineIds: big.lineIds, issues: [expect.objectContaining({ code: "CAMPAIGN_TOO_LARGE_FOR_ONE_LAUNCH", blocking: true, message: expect.stringMatching(/needs \d+ creation steps, and one launch takes at most 1100 on an account/) })] }]);
    expect(c.proposals.flatMap(p => p.campaignKeys).sort()).toEqual(["fr-meta-awa-xmas-hlv", "fr-tt-awa-rent-hlv"]);
    for (const p of c.proposals) expect(() => validatePlan(planSchema.parse(p.plan) as never)).not.toThrow();
  });
  it("never puts more media in a launch than the person's plan takes", () => {
    const { doc, accounts, providerFacts } = boundFr();
    const campaigns = translate(doc, providerFacts).campaigns;
    const open = compose(doc, campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: "Halvane FA27" });
    const most = Math.max(...open.proposals.map(p => p.plan.assets.length));
    expect(most).toBeGreaterThan(1);
    const capped = compose(doc, campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: "Halvane FA27", maxAssets: 1 });
    for (const p of capped.proposals) expect(p.plan.assets.length).toBeLessThanOrEqual(1);
    expect(capped.blocked.some(b => b.issues.some(i => i.code === "CAMPAIGN_TOO_MANY_MEDIA" && /at most 1 on this plan/.test(i.message)))).toBe(true);
    const keys = (x: typeof open) => [...x.proposals.flatMap(p => p.campaignKeys), ...x.blocked.map(b => b.campaignKey)].sort();
    expect(keys(capped)).toEqual(keys(open));
  });
});

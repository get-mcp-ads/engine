import { describe, expect, it } from "vitest";
import { matchAccounts, summarize } from "../../src/media-plan/checks";
import { summarizeLaunch } from "../../src/media-plan/tools";
import { composeMultisources, multisources } from "./multisources";

describe("Demo multi-source media plan", () => {
  it("binds its nine accounts to the workspace without a question", () => {
    const { doc } = multisources();
    const matches = matchAccounts(doc, doc.accounts.map(a => ({ platform: a.platform, accountId: a.accountId!, accountName: a.accountName, currency: "EUR" })));
    expect(matches.map(m => m.how)).toEqual(Array(9).fill("exact"));
  });

  it("composes every Meta and TikTok line into proposals the Launcher accepts", () => {
    const { c } = composeMultisources(["meta_ads", "tiktok_ads"]);
    expect(c.blocked).toEqual([]);
    const lines = new Set(c.proposals.flatMap(p => p.lineIds));
    expect([...lines].sort()).toEqual(["fr-meta-awa-lnch-2544", "fr-meta-awa-lnch-4565", "fr-meta-lea-ao", "fr-meta-tra-ao", "fr-meta-vv-lnch", "fr-tt-awa-lnch", "fr-tt-tra-ao", "fr-tt-vv-lnch"]);
    expect(c.proposals.reduce((n, p) => n + p.campaigns, 0)).toBe(7);
    expect(c.proposals.reduce((n, p) => n + p.ads, 0)).toBe(13);
  });

  it("prepares the whole plan, nine platforms, in one proposal the Launcher accepts", () => {
    const { t, c } = composeMultisources();
    expect(t.skipped).toEqual([]);
    expect(c.blocked).toEqual([]);
    expect(c.proposals).toHaveLength(1);
    const p = c.proposals[0];
    expect(p.lineIds.sort()).toEqual(multisources().doc.lines.map(l => l.id).sort());
    expect(p.platforms.sort()).toEqual(["bing_ads", "google_ads", "meta_ads", "openai_ads", "pinterest_ads", "reddit_ads", "snapchat_ads", "tiktok_ads", "x_ads"]);
    expect(p.plan.activate).toBe(false);
    const warnings = t.campaigns.flatMap(x => x.issues).filter(i => !i.blocking).map(i => `${i.code}:${i.lineId}`).sort();
    expect(warnings).toEqual(["AGE_NOT_TARGETED:fr-msa-search-ao", "AGE_NOT_TARGETED:fr-oai-tra-ao", "AGE_NOT_TARGETED:fr-rdt-tra-lnch", "LEARNING_RISK:fr-meta-lea-ao"]);
    console.log(p.campaigns, "campaigns,", p.adSets, "ad sets,", p.ads, "ads;", p.plan.targets.map(x => `${x.platform}:${x.steps.length}`).join(" "));
  });

  it("keeps a daily campaign budget daily: 10 EUR a day over the flight is 10 EUR a day, not the flight total spread", () => {
    const { t } = composeMultisources(["meta_ads"], doc => { const l = doc.lines.find(x => x.id === "fr-meta-lea-ao")!; l.budget = { ...l.budget, level: "campaign", mode: "daily", period: "daily", amount: 10 }; });
    const c = t.campaigns.find(x => x.campaignKey === "fr-meta-lea-ao")!;
    expect(c.budget).toMatchObject({ level: "campaign", mode: "daily", dailyBudget: 10 });
  });

  it("follows what each platform will create, line by line: 15 campaigns, 16 ad sets, 26 ads", () => {
    const { c } = composeMultisources();
    const p = c.proposals[0];
    const view = summarizeLaunch({ id: "x", targets: p.plan.targets }, p.lineIds, p.stepLines);
    expect(view.planned).toEqual({ campaigns: 15, adSets: 16, ads: 26 });
    for (const row of view.byPlatform) expect(row.planned.campaigns, row.platform).toBeGreaterThan(0);
    for (const id of p.lineIds) expect(view.byLine[id].planned.ads, id).toBeGreaterThan(0);
  });

  it("totals each line over its flight: 5 370 EUR for the plan, not the sum of its daily amounts", () => {
    const { doc, facts } = multisources();
    const t = composeMultisources().t;
    const s = summarize(doc, t, facts);
    expect(s.totals.planned).toBe(5370);
    expect(s.checks.find(x => x.code === "TOTAL_MISMATCH")).toBeUndefined();
  });
});

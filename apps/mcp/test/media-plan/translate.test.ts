import { describe, expect, it } from "vitest";
import { translate } from "../../src/media-plan/translate";
import { renderName, templatePattern } from "../../src/media-plan/naming";
import { documentSchema } from "../../src/media-plan/document";
import { facts, templatePlan, truth } from "./fixtures";

const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map(k => [k, canon((v as Record<string, unknown>)[k])])) : v;

describe("media plan document and translation", () => {
  it("accepts the three ground-truth documents", () => {
    for (const k of ["template", "agency", "agencyV2"]) expect(documentSchema.safeParse(truth[k].document).success).toBe(true);
  });
  it("translates the template plan exactly as the ground truth: names, flights, targeting, budgets, ads and UTM", () => {
    const t = translate(templatePlan(), facts);
    const expected = truth.template.translation as Record<string, any>[];
    expect(t.campaigns.map(c => c.campaignKey).sort()).toEqual(expected.map(e => e.campaignKey).sort());
    for (const e of expected) {
      const c = t.campaigns.find(x => x.campaignKey === e.campaignKey)!;
      const { note: _note, ...budget } = e.budget;
      expect(c.campaignName, e.campaignKey).toBe(e.campaignName);
      expect(canon(c.budget), e.campaignKey).toEqual(canon(budget));
      expect(c.issues.map(i => i.code).sort(), e.campaignKey).toEqual(e.issues.map((i: { code: string }) => i.code).sort());
      expect(c.adSets).toHaveLength(e.adSets.length);
      e.adSets.forEach((s: Record<string, any>, i: number) => {
        const g = c.adSets[i] as unknown as Record<string, any>;
        for (const k of ["name", "language", "share", "flight", "targeting", "placements", "frequencyCap", "bid", "brandSafety", "budget", "conversion", "dayparting"]) expect(canon(g[k] ?? null), `${e.campaignKey}[${i}].${k}`).toEqual(canon(s[k] ?? null));
        expect(g.ads.map((a: any) => ({ creativeId: a.creativeId, name: a.name, ...(a.url ? { url: a.url } : {}) }))).toEqual(s.ads);
      });
    }
  });
  it("names from the template and reads a name back into its tokens", () => {
    const naming = templatePlan().naming!;
    const r = renderName("campaign", naming, { market: "BE-FR", brandCode: "Quartelo", objectiveCode: "SAL", flightCode: "BF", platformCode: "META" }, { start: "2027-11-15" });
    expect(r).toEqual({ name: "BE-FR_QUARTELO_SAL_BF_META_202711", unresolved: [], misplaced: [] });
    expect(renderName("campaign", naming, { market: "FR" }, {}).unresolved).toContain("brandCode");
    expect(renderName("campaign", { ...naming, campaign: "{creativeCode}_{market}" }, { market: "FR" }).misplaced).toEqual(["creativeCode"]);
    expect(templatePattern(naming.campaign, naming.separator).exec("FR_HLV_AWA_RENT_META_202708")?.groups).toMatchObject({ market: "FR", brandCode: "HLV", flightCode: "RENT" });
  });
});

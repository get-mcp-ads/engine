import { describe, expect, it } from "vitest";
import { compose } from "../../src/media-plan/compose";
import { summarize } from "../../src/media-plan/checks";
import { translate } from "../../src/media-plan/translate";
import { resolvePlaces } from "../../src/media-plan/places/registry";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { multisources } from "./multisources";

const out = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
const CITY: Record<string, string> = { Paris: "2968", Lyon: "770236", Marseille: "1035788", Nice: "1011547" };
const provider = async (_: string, a: Record<string, any>) => out({ type: a.type, results: (a.queries as string[]).map(q => ({ query: q, data:
  a.type === "adlocale" ? (q === "French" ? [{ key: 1003, name: "French (All)" }] : [])
  : a.locationTypes[0] === "region" ? (q === "Ile-de-France" ? [{ key: "1060", name: "Ile-de-France", type: "region", country_code: "FR" }] : [])
  : CITY[q] ? [{ key: CITY[q], name: q, type: "city", country_code: "FR", region: "x" }] : [] })) });

async function prepared() {
  const { doc, facts, accounts } = multisources("metaQ4");
  await resolvePlaces(provider, doc);
  const t = translate(doc, facts);
  const c = compose(doc, t.campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000004", version: 1, name: doc.frame.name });
  for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
  return { doc, t, c, facts, steps: c.proposals.flatMap(p => p.plan.targets.flatMap(tg => tg.steps)) };
}
const setOf = (t: ReturnType<typeof translate>, lineId: string) => t.campaigns.flatMap(c => c.adSets).find(s => s.lineId === lineId)!;

describe("the Meta T4 2027 plan", () => {
  it("spends its 12 000 EUR to the cent: every line on its exact total, nothing left over, nothing past it", async () => {
    const { doc, t, c, facts } = await prepared();
    expect(c.blocked).toEqual([]);
    const sets = t.campaigns.flatMap(x => x.adSets);
    expect(sets.filter(s => s.budget?.mode === "daily").map(s => s.lineId)).toEqual(["m4-lyon-tra"]);
    const spent = (s: (typeof sets)[number]) => s.budget?.mode === "lifetime" ? s.budget.lifetimeBudget : s.budget!.schedule.reduce((n, x) => n + x.dailyBudget * x.activeDays, 0) + s.budget!.remainder;
    expect(sets.filter(s => s.budget?.mode === "daily").every(s => s.budget!.mode === "daily" && s.budget!.remainder === 0)).toBe(true);
    expect(Math.round(sets.reduce((n, s) => n + spent(s), 0) * 100)).toBe(1_200_000);
    const summary = summarize(doc, t, facts);
    expect(summary.checks.filter(x => x.code === "TOTAL_MISMATCH")).toEqual([]);
    const line = (id: string) => summary.lines.find(l => l.id === id)!;
    expect(line("m4-fr-awa-img").created).toEqual({ budget: "lifetime", amount: 1500, level: "adset" });
    expect(line("m4-lyon-tra").created).toEqual({ budget: "daily", amount: 9.25, level: "adset" });
    const args = c.proposals.flatMap(p => p.plan.targets.flatMap(tg => tg.steps)).filter(s => s.tool === "meta_create_adset").map(s => s.arguments as any);
    expect(Math.round(args.reduce((n: number, a: any) => n + (a.lifetimeBudget ?? a.dailyBudget * 84), 0) * 100)).toBe(1_200_000);
  });
  it("targets each city with its radius, and France without Ile-de-France and Lyon", async () => {
    const { t } = await prepared();
    expect(setOf(t, "m4-paris-tra").targeting.native.geo_locations).toEqual({ cities: [{ key: "2968", radius: 20, distance_unit: "kilometer" }] });
    expect(setOf(t, "m4-lyon-tra").targeting.native.geo_locations).toEqual({ cities: [{ key: "770236", radius: 16, distance_unit: "kilometer" }] });
    expect((setOf(t, "m4-sud-awa").targeting.native.geo_locations as any).cities.map((x: any) => x.radius)).toEqual([40, 40]);
    expect(setOf(t, "m4-frout-tra").targeting.native).toMatchObject({ geo_locations: { countries: ["FR"] }, excluded_geo_locations: { regions: [{ key: "1060" }], cities: [{ key: "770236" }] } });
  });
  it("makes one ad per visual with its 4:5, 9:16 and wide files, and keeps the square-only line a plain ad", async () => {
    const { steps, c } = await prepared();
    const feeds = steps.filter(s => s.tool === "meta_create_adcreative").map(s => (s.arguments as any).spec.asset_feed_spec).filter(Boolean);
    expect(feeds.filter((f: any) => f.ad_formats[0] === "SINGLE_IMAGE").every((f: any) => f.images.length === 3)).toBe(true);
    expect(feeds.filter((f: any) => f.ad_formats[0] === "SINGLE_VIDEO").every((f: any) => f.videos.length === 3 && f.videos.every((v: any) => v.thumbnail_hash))).toBe(true);
    expect(steps.filter(s => s.tool === "meta_create_adset")).toHaveLength(10);
    expect(steps.filter(s => s.tool === "meta_create_ad")).toHaveLength(10);
    expect(c.proposals.reduce((n, p) => n + p.ads, 0)).toBe(10);
  });
});

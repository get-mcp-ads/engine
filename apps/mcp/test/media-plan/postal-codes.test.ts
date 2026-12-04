import { describe, expect, it } from "vitest";
import { composeMultisources } from "./multisources";

const PARIS = ["75001", "75002", "75011", "92100"];
const withParis = (lineIds: string[], over: Record<string, unknown> = {}) => (doc: any) => {
  doc.markets.push({ ...doc.markets.find((m: any) => m.id === "FR"), id: "FR-PARIS", label: "Paris and Boulogne", postalCodes: PARIS, ...over });
  for (const l of doc.lines) if (lineIds.includes(l.id)) l.marketId = "FR-PARIS";
};

describe("postal codes from a media plan", () => {
  it("targets a Meta ad set at the market's postal codes, keyed by country, without the whole country", () => {
    const { doc, c } = composeMultisources(["meta_ads"], withParis(["t-meta-tra"]), "t1");
    expect(c.blocked).toEqual([]);
    const steps = c.proposals.flatMap(p => p.plan.targets.flatMap(t => t.steps));
    const line = doc.lines.find(l => l.id === "t-meta-tra")!;
    const adSet = steps.find(s => s.tool === "meta_create_adset" && (s.arguments as any).configuration.targeting.geo_locations.zips)!;
    const geo = (adSet.arguments as any).configuration.targeting.geo_locations;
    expect(geo).toEqual({ zips: PARIS.map(code => ({ key: `FR:${code}` })) });
    expect(steps.filter(s => s.tool === "meta_create_adset" && s !== adSet).every(s => (s.arguments as any).configuration.targeting.geo_locations.countries?.[0] === "FR")).toBe(true);
    expect((adSet.arguments as any).configuration.dsa_beneficiary).toBeTruthy();
    expect(line.marketId).toBe("FR-PARIS");
  });
  it("refuses postal codes on another platform, across two countries, or beside regions, by name", () => {
    const other = composeMultisources(["google_ads"], withParis(["t-gads-dg"]), "t1");
    expect(other.c.blocked.flatMap(b => b.issues.map(i => i.code))).toContain("POSTAL_CODES_NOT_PREPARED");
    const two = composeMultisources(["meta_ads"], withParis(["t-meta-tra"], { countries: ["FR", "BE"] }), "t1");
    expect(two.c.blocked.flatMap(b => b.issues.map(i => i.code))).toEqual(["POSTAL_CODES_COUNTRY"]);
    const both = composeMultisources(["meta_ads"], withParis(["t-meta-tra"], { regions: ["Ile-de-France"] }), "t1");
    expect(both.c.blocked.flatMap(b => b.issues.map(i => i.code))).toEqual(["POSTAL_CODES_AND_REGIONS"]);
  });
});

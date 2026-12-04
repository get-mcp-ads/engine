import { describe, expect, it } from "vitest";
import { brandMatcher, foldBrand } from "../src/brand-match";
import { BRAND_TERMS_TOOL, CANDIDATE_COLUMNS, EXCLUDED_COLUMNS, detectBrandTerms, siteLabel } from "../src/brand-terms";
import { ALWAYS, gatewayCatalogue } from "../src/gateway";
import { featureFor, toolAllowed } from "../src/tool-access";
import { STORE_QUERIES, STORE_WORKSPACE, storeCall, type StoreCall } from "./fixtures/brand-department-store";

const NOW = new Date("2026-10-25T08:00:00Z");

describe("brand matching", () => {
  const brand = brandMatcher(["Harrington Stores"]);
  it("reads the brand alone however it is typed", () => {
    for (const q of ["harrington stores", " harrington  stores ", "Harrington Stores", "harringt\u00f3n stores", "harrington-stores", "harringtonstores",
      "harrington store", "harringtons stores", "stores harrington", "harringtonstores.co.uk", "www.harringtonstores.com", "harrington stores."]) {
      expect(brand.segment(q), q).toBe("pure");
    }
  });
  it("reads the brand with other words as modifier, and other searches as no brand", () => {
    for (const q of ["harrington stores manchester", "harrington stores opening hours", "opening hours harrington stores", "harrington stores downtown", "gift card harrington store"])
      expect(brand.segment(q), q).toBe("modifier");
    for (const q of ["handbag", "ugg", "harrington", "stores", "xharrington stores", "harrington storesz"]) expect(brand.segment(q), q).toBeNull();
  });
  it("handles apostrophes and keeps short brands on word boundaries", () => {
    const macys = brandMatcher(["Macy's"]);
    for (const q of ["macy's", "macy\u2019s", "macys", "macy s", "MACY'S", "mac\u00ff's"]) expect(macys.segment(q), q).toBe("pure");
    expect(macys.segment("macy's london")).toBe("modifier");
    const gap = brandMatcher(["gap"]);
    expect(gap.segment("gap kids")).toBe("modifier");
    expect(gap.segment("singapore")).toBeNull();
  });
  it("writes patterns RE2 and GAQL read the same: no backslash, no quote", () => {
    const m = brandMatcher(["levi's", "harrington stores"]);
    for (const p of [m.any, m.pure]) {
      expect(p.startsWith("(?i)")).toBe(true);
      expect(p).not.toMatch(/[\\'"]/);
    }
    expect(m.pure).toContain("^");
  });
  it("drops a term another one already covers", () => {
    expect(brandMatcher(["harrington stores", "Harrington Store", "harringtonstores", "harrington stors"]).terms).toEqual(["harrington stores", "harrington stors"]);
    expect(foldBrand(" Ph\u0153nix & Co ")).toBe("phoenix co");
  });
});

describe("brand detection, department store (synthetic)", async () => {
  const calls: StoreCall[] = [];
  const out = await detectBrandTerms({}, storeCall(calls), { workspaceName: STORE_WORKSPACE, now: NOW });
  const row = (term: string) => out.candidates.rows.find((r) => r.term === term);

  it("finds the advertiser's own brand, its real misspellings, and covers its spellings", () => {
    expect(out.brand).toBe("harrington stores");
    expect(out.brand_terms[0]).toBe("harrington stores");
    expect(out.brand_terms).toEqual(expect.arrayContaining(["harington stores", "herrington stores", "harrinton stores"]));
    expect(row("harrington stores")).toMatchObject({ kind: "name", confidence: "high", use: true, brand_keyword: "EXACT,PHRASE" });
    expect(row("harrington store")).toMatchObject({ kind: "plural", covered_by: "harrington stores" });
    expect(row("harringtonstores")).toMatchObject({ kind: "spacing", covered_by: "harrington stores" });
    expect(row("stores harrington")).toMatchObject({ kind: "order", covered_by: "harrington stores" });
    expect(out.brand_terms).not.toContain("harrington store");
    expect(row("harrinton stores")).toMatchObject({ kind: "misspelling", confidence: "medium", use: true, organic_impressions: null, paid_impressions: 200 });
    expect(Object.keys(out.candidates.rows[0])).toEqual(CANDIDATE_COLUMNS);
  });

  it("never takes the brands it sells nor product words", () => {
    const all = out.brand_terms.map(foldBrand);
    for (const t of ["ugg", "chanel", "handbag", "longchamp tote", "perfume for women", "stores", "harrington jacket"]) expect(all).not.toContain(t);
    const reason = (term: string) => out.excluded.rows.find((r) => r.term === term)?.reason;
    expect(reason("ugg")).toBe("sold_brand");
    expect(reason("chanel")).toBe("sold_brand");
    expect(reason("handbag")).toBe("generic_words");
    expect(reason("perfume for women")).toBe("generic_words");
    expect(reason("longchamp tote")).toBe("not_own_brand");
    expect(reason("stores")).toBe("generic_word");
    expect(out.excluded.rows.find((r) => r.term === "ugg boots")).toMatchObject({ reason: "sold_brand", campaign: "UK_Search_Brands_UGG" });
    expect(Object.keys(out.excluded.rows[0])).toEqual(EXCLUDED_COLUMNS);
  });

  it("keeps a lone word of the name out when it also means other things", () => {
    expect(row("harrington")).toMatchObject({ kind: "partial", confidence: "medium", use: false });
    expect(out.handover).toContain('Not used: "harrington"');
  });

  it("tells the brand's own campaigns from the ones on brands it sells", () => {
    expect(out.paid?.bids_on_brand).toBe(true);
    expect(out.paid?.own_brand_campaigns.map((c) => c.id)).toEqual(["101"]);
    expect(out.paid?.other_brand_campaigns.map((c) => c.id).sort()).toEqual(["102", "103"]);
    expect(row("harrington manchester")).toMatchObject({ kind: "campaign_keyword", use: false });
  });

  it("picks the workspace's own Search Console site and Google Ads account", () => {
    expect(out.accounts.search_console).toMatchObject({ account_id: "sc-domain:harringtonstores.co.uk", ambiguous: false });
    expect(out.accounts.google_ads).toMatchObject({ account_id: "1112223334", ambiguous: false, read: true });
    expect(calls.map((c) => c.tool)).toEqual(["list_accounts", "gsc_query_search_analytics", "gsc_query_search_analytics", "google_ads_run_gaql", "google_ads_run_gaql", "google_ads_run_gaql"]);
    expect(calls[1].args.dateRange).toEqual({ startDate: "2026-07-25", endDate: "2026-10-22" });
    expect(String(calls[5].args.query)).toContain("campaign.id IN (101, 102, 103)");
  });

  it("previews brand alone against brand with other words, from sums", () => {
    const p = out.preview!;
    expect(p.alone.top[0]).toBe("harrington stores");
    expect(p.with_other_words.top).toEqual(expect.arrayContaining(["harrington stores manchester", "harrington stores opening hours", "harrington stores ugg"]));
    expect(p.alone.ctr).toBe(Math.round((p.alone.clicks / p.alone.impressions) * 10000) / 10000);
    expect(p.alone.impressions + p.with_other_words.impressions).toBe(p.brand_impressions);
    expect(out.handover).toMatch(/^Brand terms: "harrington stores"/);
    expect(out.handover).toContain("harringtonstores.co.uk");
    expect(out.handover).not.toMatch(/\u2014/);
  });
});

describe("brand detection, edge cases", () => {
  it("reads only Search Console when paid search is skipped, and says when nothing carries the name", async () => {
    const calls: StoreCall[] = [];
    const organic = await detectBrandTerms({ site_url: "sc-domain:harringtonstores.co.uk", google_ads_account_id: "none", since: "2026-09-01", until: "2026-09-30" }, storeCall(calls), { now: NOW });
    expect(calls.map((c) => c.tool)).toEqual(["gsc_query_search_analytics", "gsc_query_search_analytics"]);
    expect(organic.paid).toBeNull();
    expect(organic.brand_terms[0]).toBe("harrington stores");
    const none = await detectBrandTerms({ site_url: "sc-domain:unknown-shop.com", google_ads_account_id: "none" }, storeCall(), { now: NOW });
    expect(none.brand_terms).toEqual([]);
    expect(none.notes.join(" ")).toContain("No search for the site's name");
  });
  it("keeps going on organic evidence when Google Ads fails", async () => {
    const call = storeCall();
    const out = await detectBrandTerms({}, async (tool, args) => { if (tool === "google_ads_run_gaql") throw new Error("PERMISSION_DENIED"); return call(tool, args); }, { workspaceName: STORE_WORKSPACE, now: NOW });
    expect(out.brand_terms[0]).toBe("harrington stores");
    expect(out.paid).toBeNull();
    expect(out.notes.join(" ")).toContain("Google Ads could not be read");
    expect(out.accounts.google_ads?.read).toBe(false);
  });
  it("names the registrable label of a property", () => {
    expect(siteLabel("sc-domain:harringtonstores.co.uk")).toBe("harringtonstores");
    expect(siteLabel("https://www.harringtonstores.com/en/")).toBe("harringtonstores");
    expect(siteLabel("https://manchester.harringtonstores.co.uk/")).toBe("harringtonstores");
  });
  it("keeps the fixture a department store: its sold brands outweigh its own misspellings", () => {
    const impressions = (q: string) => STORE_QUERIES.find(([x]) => x === q)![2];
    expect(impressions("ugg")).toBeGreaterThan(impressions("harington stores"));
  });
});

describe("detect_brand_terms on the gateway", () => {
  it("is callable, discoverable and never listed", () => {
    expect(ALWAYS.some((t) => t.name === BRAND_TERMS_TOOL)).toBe(false);
    const entry = gatewayCatalogue().find((t) => t.name === BRAND_TERMS_TOOL);
    expect(entry?.annotations.readOnlyHint).toBe(true);
    expect(Object.keys(entry?.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(["site_url", "google_ads_account_id", "workspace_id"]));
    expect(featureFor(BRAND_TERMS_TOOL)).toBeNull();
    expect(toolAllowed(BRAND_TERMS_TOOL, "pro")).toBe(true);
  });
});

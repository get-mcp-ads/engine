import { describe, it, expect } from "vitest";
import { reportSchema } from "./contracts";
import { REPORT_CATALOG, validateReportFields } from "./catalog";
import { segmentDates, segmentRange } from "./policy";
import { resolveSheetQuery, sheetConfigSchema } from "./sheets";

const input = { source: "adjust", account_ids: ["app-with-hyphens"], date_range: { start: "2026-10-01", end: "2026-10-07" }, level: "account", dimensions: ["os_name", "network"], metrics: ["installs", "qa_purchase_events", "revenue", "revenue_total_d7", "skad_installs"] };
describe("Adjust saved report contract", () => {
  it("accepts native metrics and opaque app IDs without imposing an ad campaign hierarchy", () => {
    const q = reportSchema.parse({ ...input, dimensions: ["os_name", "ad_account_id", "campaign_id_network"] });
    expect(q.account_ids).toEqual(["app-with-hyphens"]);
    expect(() => validateReportFields(q)).not.toThrow();
    expect(REPORT_CATALOG.adjust!.defaults.dimensions).toContain("os_name");
  });
  it("keeps a native period report as one segment for rates, unique counts and cohorts", () => {
    const q = reportSchema.parse(input);
    expect(segmentDates(q)).toEqual(["2026-10-01"]);
    expect(segmentRange(q, "2026-10-01")).toEqual(input.date_range);
    const daily = reportSchema.parse({ ...input, dimensions: ["date", "os_name"] });
    expect(segmentDates(daily)).toHaveLength(7);
    expect(segmentRange(daily, "2026-10-03")).toEqual({ start: "2026-10-03", end: "2026-10-03" });
  });
  it("rejects ambiguous grains, context collisions and options for other sources", () => {
    for (const q of [
      { ...input, dimensions: ["date", "day"] },
      { ...input, metrics: ["timezone"] },
      { ...input, dimensions: ["fake_dimension"] },
      { ...input, source: "meta_ads", dimensions: ["date"], metrics: ["spend"], adjust_options: { currency: "EUR" } },
    ]) expect(() => validateReportFields(reportSchema.parse(q))).toThrow();
    for (const opts of [{ environment: "sandbox" }, { os_names: [] }, { utc_offset: "+14:30" }, { currency: "Euro" }, { cohort_maturity: "fake" }])
      expect(reportSchema.safeParse({ ...input, adjust_options: opts }).success).toBe(false);
  });
  it("retains every measurement setting on a daily Sheets refresh", () => {
    const query = reportSchema.parse({ ...input, adjust_options: { currency: "EUR", utc_offset: "+02:00", attribution_source: "first", attribution_types: ["click"], reattributed: "false", ad_spend_mode: "adjust", cohort_maturity: "mature", os_names: ["android"], iap_revenue_mode: "GROSS_70" } });
    const c = sheetConfigSchema.parse({ name: "Adjust mobile", query, period: { type: "rolling", days: 7 }, schedule: { type: "daily", timezone: "Europe/Paris" } });
    expect(resolveSheetQuery(c, new Date("2026-10-12T08:00:00Z")).adjust_options).toEqual(query.adjust_options);
  });
});

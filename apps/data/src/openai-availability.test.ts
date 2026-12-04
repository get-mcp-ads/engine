import { expect, it, vi } from "vitest";
import { dataSourceEnabled, requireDataSourceEnabled } from "@get-mcp-ads/data/source-availability";
import { sheetOptions } from "./sheet-exports";
import { openapi } from "./openapi";
import { reportSchema } from "@get-mcp-ads/data";
it("uses the same disabled-by-default gate for Data and Sheets discovery", async () => {
  const sql = vi.fn(async () => []), principal = { orgId: "org", workspaceId: "workspace", accounts: [] } as any;
  const disabled = await sheetOptions(sql, principal);
  expect(disabled.catalog).not.toHaveProperty("openai_ads");
  const enabled = await sheetOptions(sql, principal, { source: "openai_ads", include_field_details: true }, { ADS_OPENAI_ENABLED: "true" });
  expect(enabled.catalog).toHaveProperty("openai_ads");
  expect(dataSourceEnabled("openai_ads", {})).toBe(false); expect(dataSourceEnabled("openai_ads", { ADS_OPENAI_ENABLED: "true" })).toBe(true);
  expect(() => requireDataSourceEnabled("openai_ads", {})).toThrow("ChatGPT Ads is not enabled");
});
it("publishes the reporting breakdowns and the same attribution contract used by saved exports", async () => {
  const sql = vi.fn(async () => []), principal = {orgId: "org", workspaceId: "workspace", accounts: []} as any;
  const options = await sheetOptions(sql, principal, {source: "openai_ads", include_field_details: true}, {ADS_OPENAI_ENABLED: "true"});
  expect(options.catalog.openai_ads.dimensions).toEqual(expect.arrayContaining(["country", "device", "platform"]));
  const schema = openapi().components.schemas.ReportQuery.properties.openai_ads_options;
  expect(schema.properties.attribution_window_days.enum).toEqual([7,14,30]);
  expect(schema.properties.view_through_attribution_window_days.enum).toEqual([0,1]);
  expect(schema.properties.attribution_time_basis.enum).toEqual(["ad_event_time", "conversion_time"]);
  const query = reportSchema.parse({source: "openai_ads", account_ids: ["adacct_reporting"], date_range: {start: "2026-10-14", end: "2026-10-18"}, openai_ads_options: {view_through_attribution_window_days: 0}});
  expect(query.openai_ads_options).toEqual({attribution_window_days: 30, view_through_attribution_window_days: 0, attribution_time_basis: "ad_event_time"});
});

import { expect, it, vi } from "vitest";
import { dataSourceEnabled, requireDataSourceEnabled } from "@get-mcp-ads/data/source-availability";
import { sheetOptions } from "./sheet-exports";
import { openapi } from "./openapi";
it("serves AppsFlyer in Data and Sheets without a deployment switch, including saved accounts", async () => {
  const sql = vi.fn(async () => []), principal = { orgId: "org", workspaceId: "workspace", accounts: [{ source: "appsflyer", account_id: "com.example.qa" }, { source: "meta_ads", account_id: "act_1" }] } as any;
  const options = await sheetOptions(sql, principal, { source: "appsflyer", include_field_details: true });
  expect(options.accounts).toHaveLength(2); expect(options.catalog.appsflyer?.metrics).toContain("installs"); expect(options.field_details?.appsflyer?.dimensions.date.apiField).toBe("install_time");
  expect(dataSourceEnabled("appsflyer", {})).toBe(true); expect(() => requireDataSourceEnabled("appsflyer", {})).not.toThrow();
});
it("describes persisted AppsFlyer localization and filters in the Data API contract", () => {
  const schema = openapi().components.schemas.ReportQuery.properties.appsflyer_options;
  expect(schema.properties.currency.enum).toEqual(["USD", "preferred"]); expect(schema.properties.timezone.enum).toEqual(["UTC", "preferred"]); expect(schema.properties.native_filters.additionalProperties).toBe(false);
});

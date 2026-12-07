import { describe, expect, it } from "vitest";
import { metricAlertSchema } from "@get-mcp-ads/data/alerts";

const base = { name: "Spend", account_id: "act_1", campaign_id: "10", metric: "spend", period: "today", comparison: "above", threshold: 100 };

describe("alert recipients", () => {
  it("are written in lower case and stay optional", () => {
    expect(metricAlertSchema.parse({ ...base, recipients: [" Ana@Agency.test "] }).recipients).toEqual(["ana@agency.test"]);
    expect(metricAlertSchema.parse(base)).not.toHaveProperty("recipients");
  });
  it("refuse a repeated address, something that is not an address, and more than ten", () => {
    expect(() => metricAlertSchema.parse({ ...base, recipients: ["a@b.test", "A@b.test"] })).toThrow(/once/);
    expect(() => metricAlertSchema.parse({ ...base, recipients: ["#team-alerts"] })).toThrow();
    expect(() => metricAlertSchema.parse({ ...base, recipients: Array.from({ length: 11 }, (_, i) => `p${i}@b.test`) })).toThrow();
  });
});

import { describe, it, expect } from "vitest";
import {
  alertConfigSchema,
  metricAlertSchema,
  alertToolSchemas,
  alertWindows,
  evaluateAlert,
  type AlertObservation,
} from "./alerts";
const config = metricAlertSchema.parse({
  name: "ROAS drop",
  account_id: "act_1",
  campaign_id: "10",
  metric: "roas",
  period: "last_7_complete_days",
  comparison: "decrease_percent",
  threshold: 20,
});
const observation: AlertObservation = {
  spend: 100,
  purchases: 5,
  purchase_value: 300,
  currency: "EUR",
  timezone: "Europe/Paris",
  campaign_id: "10",
  campaign_name: "Test",
  window: { since: "2026-09-01", until: "2026-09-07" },
  extracted_at: "2026-09-08T08:00:00Z",
};
describe("Alert semantics", () => {
  it("rejects incompatible alert breakdowns before a source query", () => {
    const valid = { ...config, level: "ad" as const, scope: "all_active" as const, campaign_id: undefined, metric: "spend" };
    expect(alertConfigSchema.safeParse({ ...valid, breakdowns: ["image_asset"] }).success).toBe(true);
    expect(alertConfigSchema.safeParse({ ...config, breakdowns: ["image_asset"] }).success).toBe(false);
    expect(alertConfigSchema.safeParse({ ...valid, breakdowns: ["platform_position"] }).success).toBe(false);
    expect(alertConfigSchema.safeParse({ ...valid, breakdowns: ["platform_position", "publisher_platform"] }).success).toBe(true);
    expect(alertConfigSchema.safeParse({ ...valid, metric: "spendShare", breakdowns: ["country"] }).success).toBe(false);
  });
  it("previews edits by default and validates the full proposed rule", () => {
    const input = {
      id: crypto.randomUUID(),
      revision: 1,
      request_id: crypto.randomUUID(),
      config,
    };
    expect(alertToolSchemas.update_alert.parse(input).preview_only).toBe(true);
    expect(
      alertToolSchemas.update_alert.safeParse({
        ...input,
        config: { ...config, threshold: 101 },
      }).success,
    ).toBe(false);
    expect(
      alertToolSchemas.update_alert.safeParse({
        ...input,
        config: { ...config, source: "google_ads" },
      }).success,
    ).toBe(false);
    expect(
      alertToolSchemas.update_alert.safeParse({
        ...input,
        email: "outsider@example.test",
      }).success,
    ).toBe(false);
  });
  it("uses advertiser calendar dates across DST and midnight", () => {
    expect(
      alertWindows(config, "Europe/Paris", new Date("2026-03-29T22:30:00Z")),
    ).toEqual({
      current: { since: "2026-03-23", until: "2026-03-29" },
      previous: { since: "2026-03-16", until: "2026-03-22" },
    });
    expect(
      alertWindows(
        { ...config, metric: "spend", period: "today" },
        "America/Los_Angeles",
        new Date("2026-09-20T01:00:00Z"),
      ).current,
    ).toEqual({ since: "2026-09-19", until: "2026-09-19" });
  });
  it("compares ratios of totals and preserves the exact threshold", () => {
    expect(
      evaluateAlert(config, observation, {
        ...observation,
        purchase_value: 400,
      }),
    ).toMatchObject({
      state: "breach",
      value: 3,
      reference: 4,
      threshold: 3.2,
    });
    expect(
      evaluateAlert(
        config,
        { ...observation, purchase_value: 320 },
        { ...observation, purchase_value: 400 },
      ).state,
    ).toBe("ok");
    expect(
      evaluateAlert(
        { ...config, metric: "cpa", comparison: "above", threshold: 19 },
        observation,
      ),
    ).toMatchObject({ state: "breach", value: 20 });
  });
  it("never substitutes zero for unknown or undefined ratios", () => {
    expect(
      evaluateAlert(config, { ...observation, spend: 0 }, observation).state,
    ).toBe("insufficient_data");
    expect(
      evaluateAlert(config, observation, { ...observation, purchase_value: 0 })
        .state,
    ).toBe("insufficient_data");
    expect(
      evaluateAlert(
        { ...config, metric: "cpa" },
        { ...observation, purchases: null },
        observation,
      ).state,
    ).toBe("insufficient_data");
    expect(
      evaluateAlert(config, observation, { ...observation, currency: "USD" })
        .state,
    ).toBe("insufficient_data");
    expect(
      evaluateAlert({ ...config, min_spend: 101 }, observation, observation)
        .state,
    ).toBe("insufficient_data");
  });
  it("rejects unbounded formulas, unknown fields, actions and unsupported periods", () => {
    expect(
      alertConfigSchema.safeParse({ ...config, formula: "eval(code)" }).success,
    ).toBe(false);
    expect(
      alertConfigSchema.safeParse({ ...config, action: "pause_campaign" })
        .success,
    ).toBe(false);
    expect(
      alertConfigSchema.safeParse({ ...config, period: "today" }).success,
    ).toBe(false);
    expect(
      alertConfigSchema.safeParse({ ...config, threshold: 101 }).success,
    ).toBe(false);
  });
});

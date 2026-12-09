import { describe, expect, it } from "vitest";
import {
  alertConfigSchema,
  alertSummary,
  alertToolSchemas,
  auditResult,
  evaluateAlert,
  keepOpenFindings,
  metricAlertSchema,
  platformLink,
  type DestinationsAlertConfig,
  type NamingAlertConfig,
} from "./alerts";
import { alertChatMessage, kindPresentation } from "./alert-messages";

describe("Existing metric rules keep their JSON", () => {
  const legacy = [
    { name: "ROAS drop", account_id: "act_1", campaign_id: "10", metric: "roas", period: "last_7_complete_days", comparison: "decrease_percent", threshold: 20 },
    { name: "Spend", source: "google_ads", account_id: "1234567890", level: "account", metric: "spend", period: "today", comparison: "above", threshold: 500, min_spend: 0, recipients: ["a@example.test"] },
    { name: "Ads", source: "tiktok_ads", account_id: "7000000000000000001", level: "ad", scope: "all_active", metric: "spend", period: "last_3_complete_days", comparison: "above", threshold: 10, min_spend: 5 },
  ];
  it("parses old JSON exactly as before kinds: no kind, no channels, same defaults", () => {
    for (const old of legacy) {
      const parsed = alertConfigSchema.parse(old);
      expect(parsed).toEqual(metricAlertSchema.parse(old));
      expect("kind" in parsed).toBe(false);
      expect("channels" in parsed).toBe(false);
      expect(alertConfigSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    }
    expect(alertConfigSchema.parse(legacy[0])).toEqual({ ...legacy[0], source: "meta_ads", min_spend: 0, purchase_event: "omni_purchase" });
  });
  it("accepts an explicit metric kind and opt-in channels without changing evaluation", () => {
    const parsed = alertConfigSchema.parse({ ...legacy[0], kind: "metric", channels: ["email", "slack"] });
    expect(parsed).toMatchObject({ kind: "metric", channels: ["email", "slack"] });
    const observation = { spend: 100, purchases: 5, purchase_value: 300, currency: "EUR", timezone: "Europe/Paris", campaign_id: "10", campaign_name: "T", window: { since: "2026-09-01", until: "2026-09-07" }, extracted_at: "2026-09-08T08:00:00Z" };
    expect(evaluateAlert(parsed, observation, { ...observation, purchase_value: 400 }).state).toBe("breach");
    expect(alertConfigSchema.safeParse({ ...legacy[0], channels: ["slack", "slack"] }).success).toBe(false);
    expect(alertConfigSchema.safeParse({ ...legacy[0], channels: ["sms"] }).success).toBe(false);
  });
  it("refuses unknown kinds and fields of another kind", () => {
    expect(alertConfigSchema.safeParse({ ...legacy[0], kind: "forecast" }).success).toBe(false);
    expect(alertConfigSchema.safeParse({ kind: "naming", name: "x", source: "meta_ads", account_id: "act_1", metric: "spend" }).success).toBe(false);
    expect(alertConfigSchema.safeParse({ kind: "naming", name: "x", source: "rtb_house", account_id: "1" }).success).toBe(false);
    expect(alertConfigSchema.safeParse({ kind: "naming", name: "x", source: "google_ads", account_id: "act_1" }).success).toBe(false);
    expect(alertConfigSchema.safeParse({ kind: "destinations", name: "x", source: "pinterest_ads", account_id: "1" }).success).toBe(false);
    expect(alertConfigSchema.safeParse({ kind: "destinations", name: "x", source: "meta_ads", account_id: "act_1", findings: ["utm", "utm"] }).success).toBe(false);
  });
  it("fills the naming defaults once, so a stored config parses to itself", () => {
    const parsed = alertConfigSchema.parse({ kind: "naming", name: "n", source: "snapchat_ads", account_id: "a1b2" });
    expect(alertConfigSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    expect(alertConfigSchema.parse({ kind: "naming", name: "n", source: "meta_ads", account_id: "act_1" })).toMatchObject({ cadence: "weekly", include_rewrite: false });
    const destinations = alertConfigSchema.parse({ kind: "destinations", name: "d", source: "google_ads", account_id: "1234567890", cadence: "daily" });
    expect(alertConfigSchema.parse(JSON.parse(JSON.stringify(destinations)))).toEqual(destinations);
    expect(destinations).toMatchObject({ findings: ["broken", "utm"] });
  });
  it("validates channel management requests", () => {
    const id = crypto.randomUUID();
    expect(alertToolSchemas.manage_alert_channel.safeParse({ channel: "slack", action: "set", webhook_url: "https://hooks.slack.com/services/T1/B2/c3", request_id: id, confirm: true }).success).toBe(true);
    expect(alertToolSchemas.manage_alert_channel.safeParse({ channel: "slack", action: "set", request_id: id, confirm: true }).success).toBe(false);
    expect(alertToolSchemas.manage_alert_channel.safeParse({ channel: "teams", action: "remove", request_id: id }).success).toBe(false);
    expect(alertToolSchemas.manage_alert_channel.safeParse({ channel: "teams", action: "test", webhook_url: "https://x", request_id: id, confirm: true }).success).toBe(false);
  });
});

describe("Scheduled naming audits", () => {
  const naming = alertConfigSchema.parse({ kind: "naming", name: "Names", source: "meta_ads", account_id: "act_1", cadence: "daily" }) as NamingAlertConfig;
  const finding = (id: string) => ({ key: `naming:campaign:${id}:Bad ${id}`, level: "campaign", id, name: `Bad ${id}`, verdict: "fix", problem: "Missing market", suggestion: `UK_${id}`, link: platformLink("meta_ads", "act_1", "campaign", id) });
  it("turns findings into stable keys, bounded, and fires only when there are some", () => {
    const r = auditResult(naming, { findings: [finding("1"), finding("2"), finding("2")], checked: 40, period: { since: "2026-11-28", until: "2026-12-04" }, warnings: [], checkedAt: "2026-12-05T06:00:00Z" });
    expect(r).toMatchObject({ state: "breach", breach_count: 2, entity_count: 40, scope: "findings" });
    expect(r.entities?.map((e) => e.key)).toEqual(["naming:campaign:1:Bad 1", "naming:campaign:2:Bad 2"]);
    expect(auditResult(naming, { findings: [], checked: 40, period: null, warnings: [], checkedAt: "x" }).state).toBe("ok");
    const many = auditResult(naming, { findings: Array.from({ length: 1200 }, (_, i) => finding(String(i))), checked: 1200, period: null, warnings: [], checkedAt: "x" });
    expect(many.entities).toHaveLength(1000);
    expect(many.breach_count).toBe(1200);
  });
  it("keeps open findings open when the audit cannot read", () => {
    const unreadable = { kind: "naming" as const, state: "insufficient_data" as const, value: null, reference: null, threshold: null, checked_at: "x", reason: "No naming convention is saved." };
    const kept = keepOpenFindings(unreadable, { open_entity_keys: ["naming:campaign:1:Bad 1"] });
    expect(kept.entities).toEqual([expect.objectContaining({ key: "naming:campaign:1:Bad 1", state: "insufficient_data" })]);
    expect(keepOpenFindings(unreadable, null).entities).toEqual([]);
    const read = auditResult(naming, { findings: [], checked: 1, period: null, warnings: [], checkedAt: "x" });
    expect(keepOpenFindings(read, { open_entity_keys: ["k"] })).toBe(read);
  });
  it("lists only the new findings, bounded, with the count of the rest and Ads Manager links", () => {
    const findings = Array.from({ length: 25 }, (_, i) => finding(String(i + 1)));
    const result = { ...auditResult(naming, { findings, checked: 30, period: { since: "2026-11-28", until: "2026-12-04" }, warnings: [], checkedAt: "x" }), new_entity_keys: [findings[24].key] };
    const p = kindPresentation({ kind: "triggered", config: naming, result, workspaceName: "Demo" });
    expect(p.title).toBe("1 new name breaks the naming convention");
    expect(p.facts).toEqual([{ label: "Names to fix", value: "25", note: "of 30 checked" }]);
    expect(p.itemsLabel).toBe("New since the last audit");
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ title: "Bad 25", level: "Campaign", detail: "Missing market", note: "Suggested:", noteValue: "UK_25", href: "https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1&selected_campaign_ids=25", linkLabel: "Open in Ads Manager" });
    expect(p.more).toBe("24 more names were reported earlier and are still open.");
    expect(p.status).toBe("Daily audit of everything that delivered from 28 Nov to 4 Dec. Only new findings send an email; reported ones stay open until fixed.");
    const first = kindPresentation({ kind: "triggered", config: naming, result: { ...result, new_entity_keys: findings.map((f) => f.key) }, workspaceName: "Demo" });
    expect(first.items).toHaveLength(10);
    expect(first.itemsLabel).toBeNull();
    expect(first.more).toBe("15 more names. Ask your assistant to open the alert to see all of them.");
    expect(first.chat.lines.at(-1)).toBe("20 more names. Ask your assistant to open the alert to see all of them.");
    expect(alertSummary(naming)).toBe("Active campaigns, ad sets, ads whose names break the client's naming convention · new findings only · Meta Ads account act_1 · daily");
    const ruleId = "9927b1b4-4a90-4d40-a29b-410bef993192";
    const chat = alertChatMessage({ kind: "triggered", config: naming, result, ruleId, workspaceName: "Demo", appUrl: "https://app.example.test/" });
    expect(chat).toEqual({
      title: p.title,
      context: "Names - Meta Ads account act_1 - Demo",
      facts: [{ label: "Names to fix", value: "25 of 30 checked" }],
      lines: ["- Bad 25: Missing market", "24 more names were reported earlier and are still open.", `Alert ID: ${ruleId}`],
      url: "https://app.example.test/dashboard",
      label: "Open the dashboard",
    });
    expect(alertChatMessage({ kind: "resolved", config: naming, result, ruleId, workspaceName: "Demo" })).toMatchObject({ title: "Every checked name follows the naming convention", url: undefined });
  });
  it("links to Ads Manager only where the link is stable", () => {
    expect(platformLink("tiktok_ads", "7000000000000000001", "ad", "1")).toBeNull();
    expect(platformLink("meta_ads", "act_1", "ad", "5")).toBe("https://adsmanager.facebook.com/adsmanager/manage/ads?act=1&selected_ad_ids=5");
    expect(platformLink("meta_ads", "act_1", "asset_group", "5")).toBeNull();
  });
});

describe("Scheduled destinations audits", () => {
  const config = alertConfigSchema.parse({ kind: "destinations", name: "Landing pages", source: "google_ads", account_id: "1234567890", cadence: "daily" }) as DestinationsAlertConfig;
  const pages = [
    { key: "destinations:broken:ad:1", level: "ad", id: "1", name: "Search | Shoes | RSA 1", verdict: "broken", problem: "Page answers 404: https://shop.example/summer-sale", spend: 40 },
    { key: "destinations:utm:asset_group:2", level: "asset_group", id: "2", name: "PMax | Bags", verdict: "utm", problem: "Missing utm_campaign; utm_source is ggl, expected google", spend: 10 },
  ];
  it("counts ads, not names, and keeps the counts per verdict", () => {
    const result = { ...auditResult(config, { findings: pages, checked: 64, period: { since: "2026-12-04", until: "2026-12-10" }, warnings: [], checkedAt: "x", counts: { broken: 1, utm: 1, ok: 62 } }), new_entity_keys: [pages[0].key] };
    expect(result).toMatchObject({ kind: "destinations", state: "breach", breach_count: 2, counts: { broken: 1, utm: 1, ok: 62 } });
    const p = kindPresentation({ kind: "triggered", config, result, workspaceName: "Demo" });
    expect(p.meta).toBe("Google Ads - Destinations audit");
    expect(p.title).toBe("1 new destination issue");
    expect(p.facts).toEqual([{ label: "Ads with an issue", value: "2", note: "of 64 checked" }]);
    expect(p.more).toBe("1 more issue was reported earlier and is still open.");
    expect(p.status).toBe("Daily audit of ads that delivered from 4 Dec to 10 Dec. Only new issues send an email; reported ones stay open until fixed.");
    const resolved = kindPresentation({ kind: "resolved", config, result, workspaceName: "Demo" });
    expect(resolved.title).toBe("No destination issue remains");
    expect(resolved.facts).toEqual([{ label: "Ads checked", value: "64" }]);
  });
  it("summarises the findings it watches", () => {
    const d = alertConfigSchema.parse({ kind: "destinations", name: "LP", source: "tiktok_ads", account_id: "7000000000000000001", findings: ["broken"] });
    expect(alertSummary(d)).toBe("Ads that delivered in the last 7 days with broken landing pages · new findings only · TikTok Ads account 7000000000000000001 · weekly");
  });
});

describe("Chat message of a metric alert", () => {
  it("is plain and short with the observed value, threshold, period and link", () => {
    const config = metricAlertSchema.parse({ name: "Spend cap", account_id: "act_1", campaign_id: "10", metric: "spend", period: "today", comparison: "above", threshold: 100, channels: ["slack"] });
    const observation = { spend: 120, purchases: null, purchase_value: null, currency: "EUR", timezone: "Europe/Paris", campaign_id: "10", campaign_name: "Summer", window: { since: "2026-12-05", until: "2026-12-05" }, extracted_at: "x" };
    const message = alertChatMessage({ kind: "triggered", config, result: evaluateAlert(config, observation), ruleId: "r1", workspaceName: "Demo", appUrl: "https://app.example.test" });
    expect(message).toEqual({
      title: "Spend is above your threshold",
      context: "Spend cap - Meta Ads account act_1 - Demo",
      lines: ["Spend: \u20ac120.00, threshold \u20ac100.00, 2026-12-05", "Alert ID: r1"],
      url: "https://app.example.test/dashboard",
      label: "Open the dashboard",
    });
  });
});

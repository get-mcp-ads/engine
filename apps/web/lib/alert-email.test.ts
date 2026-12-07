import { describe, expect, it, vi } from "vitest";
import { alertConfigSchema, auditResult, type NamingAlertConfig } from "@get-mcp-ads/data/alerts";
import { alertEmailContent } from "./alert-email";

describe("Naming audit email", () => {
  it("lists the new names to fix with their links, escapes them and names every recipient's reason", () => {
    vi.stubEnv("APP_BASE_URL", "https://app.example.com");
    const config = alertConfigSchema.parse({ kind: "naming", name: "Names", source: "meta_ads", account_id: "act_1", cadence: "weekly", recipients: ["mate@example.test"] }) as NamingAlertConfig;
    const findings = [1, 2].map((i) => ({ key: `naming:campaign:${i}:Bad <${i}>`, level: "campaign", id: String(i), name: `Bad <${i}>`, verdict: "fix", problem: "Missing market", suggestion: `UK_${i}`, link: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1&selected_campaign_ids=${i}` }));
    const result = auditResult(config, { findings, checked: 12, period: { since: "2026-11-28", until: "2026-12-04" }, warnings: [], checkedAt: "2026-12-05T06:00:00Z" });
    const email = alertEmailContent({ kind: "triggered", config, result, ruleId: "9927b1b4-4a90-4d40-a29b-410bef993192", workspaceName: "Demo" });
    expect(email.subject).toBe("Alert: 2 new names break the naming convention (Demo)");
    expect(email.text).toContain("Names to fix: 2 of 12 checked");
    expect(email.text).toContain("Bad <1>\n  Campaign: Missing market\n  Suggested: UK_1\n  Open in Ads Manager: https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1&selected_campaign_ids=1");
    expect(email.text).toContain("Weekly audit of everything that delivered from 28 Nov to 4 Dec.");
    expect(email.text).toContain("Dashboard: https://app.example.com/dashboard");
    expect(email.text).toContain("or the person who activated it added you");
    expect(email.html).toContain("Bad &lt;1&gt;");
    expect(email.html).not.toContain("Bad <1>");
    const resolved = alertEmailContent({ kind: "resolved", config, result: auditResult(config, { findings: [], checked: 12, period: null, warnings: [], checkedAt: "x" }), ruleId: "r", workspaceName: "Demo" });
    expect(resolved.subject).toBe("Resolved: Every checked name follows the naming convention (Demo)");
    expect(resolved.text).toContain("Names checked: 12");
    vi.unstubAllEnvs();
  });
});

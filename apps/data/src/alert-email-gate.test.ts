import { describe, expect, it, vi } from "vitest";
import type { Principal, Sql } from "@get-mcp-ads/data";
import { alertConfigSchema, type AlertRule } from "@get-mcp-ads/data/alerts";
import {
  ALERT_EMAIL_SETUP,
  alertEmailEnabled,
  alertOperation,
  processAlertEmail,
} from "./alerts";
import type { Env } from "./types";

const keys = vi.hoisted(() => ({ dashboardPrincipal: vi.fn() }));
vi.mock("@get-mcp-ads/data/keys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@get-mcp-ads/data/keys")>()),
  dashboardPrincipal: keys.dashboardPrincipal,
}));

const org = crypto.randomUUID(),
  user = crypto.randomUUID(),
  ruleId = crypto.randomUUID();
const config = alertConfigSchema.parse({
  name: "Gate",
  account_id: "act_1",
  campaign_id: "10",
  metric: "spend",
  period: "today",
  comparison: "above",
  threshold: 100,
});
const principal: Principal = {
  orgId: org,
  userId: user,
  workspaceId: org,
  permission: "write",
  plan: "team",
  orgCreatedAt: "2026-01-01T00:00:00Z",
  extraAccounts: 0,
  scopes: [],
  accounts: [{ source: "meta_ads", account_id: "act_1" }] as Principal["accounts"],
  destinationIds: [],
  environment: "live",
  admin: true,
  requestsPerMinute: 60,
  rowsPerMonth: 1000,
  maxConcurrent: 1,
};
const rule: AlertRule = {
  id: ruleId,
  org_id: org,
  workspace_id: org,
  user_id: user,
  revision: 1,
  config,
  state: "draft",
  next_run_at: null,
  last_checked_at: null,
  last_result: null,
  incident_open: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};
function fakeSql() {
  const queries: string[] = [];
  const sql = (async (parts: TemplateStringsArray) => {
    const text = parts.join("?");
    queries.push(text);
    if (text.includes("FROM orgs o JOIN memberships")) return [{ max_active: null }];
    if (text.includes("manage_alert_rule")) return [{ ...rule, state: "active", revision: 2 }];
    if (text.includes("SELECT * FROM alert_rules WHERE id=")) return [rule];
    if (text.includes("SELECT email FROM users")) return [{ email: "owner@example.test" }];
    return [];
  }) as unknown as Sql;
  return { sql, queries };
}
const configured = {
  APP_BASE_URL: "https://app.example.com",
  DATA_INTERNAL_SECRET: "test-secret",
  EMAIL_DELIVERY_ENABLED: "true",
} as unknown as Env;
const start = { id: ruleId, revision: 1, confirm: true };

describe("Alert email activation gate", () => {
  it("is enabled only with the explicit flag, the shared secret and the app URL", () => {
    expect(alertEmailEnabled(configured)).toBe(true);
    expect(alertEmailEnabled({ ...configured, EMAIL_DELIVERY_ENABLED: undefined })).toBe(false);
    expect(alertEmailEnabled({ ...configured, EMAIL_DELIVERY_ENABLED: "false" })).toBe(false);
    expect(alertEmailEnabled({ ...configured, DATA_INTERNAL_SECRET: undefined })).toBe(false);
    expect(alertEmailEnabled({ ...configured, APP_BASE_URL: undefined })).toBe(false);
  });
  it("refuses activation with a message that points to the SMTP setup", async () => {
    const { sql, queries } = fakeSql();
    const env = { ...configured, EMAIL_DELIVERY_ENABLED: undefined } as Env;
    await expect(
      alertOperation(sql, env, principal, "start_alert", start),
    ).rejects.toMatchObject({ code: "EMAIL_UNAVAILABLE", status: 503, message: ALERT_EMAIL_SETUP });
    expect(ALERT_EMAIL_SETUP).toContain("SMTP");
    expect(ALERT_EMAIL_SETUP).toContain("EMAIL_DELIVERY_ENABLED=true");
    expect(queries.some((q) => q.includes("manage_alert_rule"))).toBe(false);
  });
  it("activates once email delivery is enabled", async () => {
    const { sql, queries } = fakeSql();
    const result = await alertOperation(sql, configured, principal, "start_alert", start);
    expect(result.alert).toMatchObject({ state: "active", revision: 2 });
    expect(queries.some((q) => q.includes("manage_alert_rule"))).toBe(true);
  });
  it("reports the setup instructions in the alert options", async () => {
    const { sql } = fakeSql();
    const off = await alertOperation(sql, {} as Env, principal, "get_alert_options", {});
    expect(off).toMatchObject({ email_configured: false, email_setup: ALERT_EMAIL_SETUP });
    const on = await alertOperation(sql, configured, principal, "get_alert_options", {});
    expect(on.email_configured).toBe(true);
    expect(on).not.toHaveProperty("email_setup");
  });
  it("calls the dashboard only when delivery is enabled", async () => {
    const incident = {
      rule_id: ruleId,
      kind: "triggered",
      evidence: { config, revision: 1, result: {} },
      email_attempts: 1,
    };
    const queries: string[] = [];
    const sql = (async (parts: TemplateStringsArray) => {
      const text = parts.join("?");
      queries.push(text);
      if (text.startsWith("UPDATE alert_incidents SET email_state='sending'")) return [incident];
      if (text.includes("FROM orgs o JOIN memberships")) return [{ max_active: null }];
      if (text.includes("FROM alert_rules WHERE id=")) return [{ ...rule, state: "active" }];
      return [];
    }) as unknown as Sql;
    keys.dashboardPrincipal.mockResolvedValue(principal);
    const send = vi.fn<typeof fetch>(async () => Response.json({ id: "message-1" }));
    await processAlertEmail(sql, { ...configured, EMAIL_DELIVERY_ENABLED: "false" } as Env, crypto.randomUUID(), send);
    expect(send).not.toHaveBeenCalled();
    expect(queries.at(-1)).toContain("email_state=");
    expect(keys.dashboardPrincipal).toHaveBeenCalled();
    await processAlertEmail(sql, configured, crypto.randomUUID(), send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe("https://app.example.com/api/internal/alert-email");
  });
});

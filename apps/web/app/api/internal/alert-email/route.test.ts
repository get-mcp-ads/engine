import { beforeEach, describe, expect, it, vi } from "vitest";
import { dashboardToken } from "@get-mcp-ads/data/crypto";
import { alertConfigSchema, evaluateAlert } from "@get-mcp-ads/data/alerts";

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  access: vi.fn(),
  principal: vi.fn(),
  accounts: vi.fn(),
  sendMail: vi.fn(),
  createTransport: vi.fn(),
}));
vi.mock("@/lib/data-api", () => ({ dataSql: mocks.sql }));
vi.mock("@get-mcp-ads/data/alerts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@get-mcp-ads/data/alerts")>()),
  requireAlertAccess: mocks.access,
}));
vi.mock("@get-mcp-ads/data/keys", () => ({
  dashboardPrincipal: mocks.principal,
  requireAdmin: vi.fn(),
  requireUserWrite: vi.fn(),
}));
vi.mock("@get-mcp-ads/data", () => ({ requireAccounts: mocks.accounts }));
vi.mock("nodemailer", () => ({
  default: { createTransport: mocks.createTransport },
}));
import { POST } from "./route";

const id = crypto.randomUUID(),
  lease = crypto.randomUUID();
const config = alertConfigSchema.parse({
  name: "Pilot spend",
  account_id: "act_1",
  campaign_id: "10",
  metric: "spend",
  period: "today",
  comparison: "above",
  threshold: 100,
});
const result = evaluateAlert(config, {
  spend: 120,
  purchases: 0,
  purchase_value: 0,
  currency: "EUR",
  timezone: "Europe/Paris",
  campaign_id: "10",
  campaign_name: "Pilot <b>",
  window: { since: "2026-09-20", until: "2026-09-20" },
  extracted_at: "2026-09-20T12:00:00Z",
});
const identity = {
  orgId: crypto.randomUUID(),
  userId: crypto.randomUUID(),
  workspaceId: crypto.randomUUID(),
};
async function request(
  body: unknown = { id, lease_token: lease },
  secret = "test-secret",
) {
  return new Request("https://app.example.com/api/internal/alert-email", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await dashboardToken(identity.orgId, identity.userId, secret, identity.workspaceId)}`,
    },
    body: JSON.stringify(body),
  });
}

describe("Alert email delivery over SMTP", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("DATA_INTERNAL_SECRET", "test-secret");
    vi.stubEnv("APP_BASE_URL", "https://app.example.com");
    vi.stubEnv("SMTP_URL", "smtps://user:pass@smtp.example.com:465");
    vi.stubEnv("SMTP_HOST", "");
    vi.stubEnv("EMAIL_FROM", "Alerts <alerts@example.com>");
    mocks.principal.mockResolvedValue(identity);
    mocks.sql.mockResolvedValue([
      {
        rule_id: id,
        kind: "triggered",
        evidence: { config, result },
        email: "owner@example.test",
        workspace_name: "Demo",
      },
    ]);
    mocks.createTransport.mockReturnValue({ sendMail: mocks.sendMail });
    mocks.sendMail.mockImplementation(async (message: { messageId: string }) => ({
      messageId: message.messageId,
      accepted: ["owner@example.test"],
      rejected: [],
    }));
  });

  it("rejects a forged identity before anything else", async () => {
    const response = await POST(await request(undefined, "wrong-secret"));
    expect(response.status).toBe(401);
    expect(mocks.sql).not.toHaveBeenCalled();
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("rejects every call when the shared secret is missing", async () => {
    vi.stubEnv("DATA_INTERNAL_SECRET", "");
    expect((await POST(await request())).status).toBe(401);
  });

  it("answers 503 with SMTP setup instructions when email is not configured", async () => {
    vi.stubEnv("SMTP_URL", "");
    const response = await POST(await request());
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/SMTP_URL/);
    vi.stubEnv("SMTP_URL", "smtps://user:pass@smtp.example.com:465");
    vi.stubEnv("EMAIL_FROM", "");
    expect((await POST(await request())).status).toBe(503);
    expect(mocks.sql).not.toHaveBeenCalled();
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("refuses non-enrolled users, stale leases and caller-provided recipients", async () => {
    mocks.access.mockRejectedValueOnce(new Error("Not enrolled"));
    expect((await POST(await request())).status).toBe(403);
    mocks.sql.mockResolvedValueOnce([]);
    expect((await POST(await request())).status).toBe(409);
    expect(
      (await POST(await request({ id, lease_token: lease, to: "outsider@example.test" }))).status,
    ).toBe(403);
    mocks.accounts.mockImplementationOnce(() => {
      throw new Error("Account not selected");
    });
    expect((await POST(await request())).status).toBe(403);
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("sends the rebuilt email through SMTP with a stable message ID", async () => {
    const response = await POST(await request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: `<alert-${id}@example.com>` });
    expect(mocks.createTransport).toHaveBeenCalledWith("smtps://user:pass@smtp.example.com:465");
    const [message] = mocks.sendMail.mock.calls[0];
    expect(message).toMatchObject({
      from: "Alerts <alerts@example.com>",
      to: ["owner@example.test"],
      messageId: `<alert-${id}@example.com>`,
    });
    expect(message.subject).toBe("Alert: Spend above threshold (Pilot <b>)");
    expect(message.text).toContain("Observed spend: €120.00");
    expect(message.text).toContain("https://app.example.com/dashboard");
    expect(message.html).toContain("Pilot &lt;b&gt;");
    expect(message.html).not.toContain("Pilot <b>");
    expect(message.html).not.toMatch(/getmcpads\.com|<img/i);
    const [parts, ...values] = mocks.sql.mock.calls[0];
    expect(parts.join(" ")).toContain("email_lease_until>now()");
    expect(values).toEqual(
      expect.arrayContaining([lease, identity.orgId, identity.userId, identity.workspaceId]),
    );
  });

  it("also sends to the named recipients who are still members of the workspace", async () => {
    const named = { ...config, recipients: ["mate@example.test", "left@example.test"] };
    mocks.sql
      .mockResolvedValueOnce([{ rule_id: id, kind: "triggered", evidence: { config: named, result }, email: "Owner@Example.test", workspace_name: "Demo" }])
      .mockResolvedValueOnce([{ user_id: "u1", email: "owner@example.test" }, { user_id: "u2", email: "mate@example.test" }]);
    expect((await POST(await request())).status).toBe(200);
    const [message] = mocks.sendMail.mock.calls[0];
    expect(message.to).toEqual(["owner@example.test", "mate@example.test"]);
    expect(message.text).toContain("or the person who activated it added you");
  });

  it("supports SMTP_HOST settings", async () => {
    vi.stubEnv("SMTP_URL", "");
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("SMTP_USER", "user");
    vi.stubEnv("SMTP_PASSWORD", "pass");
    expect((await POST(await request())).status).toBe(200);
    expect(mocks.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "smtp.example.com",
        port: 465,
        secure: true,
        auth: { user: "user", pass: "pass" },
      }),
    );
  });

  it("answers 502 when the SMTP server refuses the message so the worker retries", async () => {
    mocks.sendMail.mockRejectedValueOnce(new Error("550 Mailbox unavailable"));
    expect((await POST(await request())).status).toBe(502);
    mocks.sendMail.mockResolvedValueOnce({ messageId: "x", accepted: [], rejected: ["owner@example.test"] });
    expect((await POST(await request())).status).toBe(502);
  });
});

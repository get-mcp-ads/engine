import { describe, expect, it, vi } from "vitest";
import { channelOf, chatPayload, maskWebhook, openWebhook, postChat, requireChannelUrl, sealWebhook } from "./alert-channels";

const SLACK = "https://hooks.slack.com/services/T0123ABCD/B0456EFGH/xYzSecretToken1234";
const SLACK_WORKFLOW = "https://hooks.slack.com/workflows/T0123ABCD/A0456EFGH/123456789012345678/abcDEF123";
const TEAMS = "https://prod-12.westeurope.logic.azure.com:443/workflows/0a1b2c3d4e5f/triggers/manual/paths/invoke?api-version=2016-06-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=AbCdEfSecretSig";
const TEAMS_DEFAULT_PORT = "https://prod-12.westeurope.logic.azure.com/workflows/0a1b2c3d4e5f/triggers/manual/paths/invoke?api-version=2016-06-01&sig=AbCdEfSecretSig";
const POWER = "https://default0a1b2c3d4e5f.02.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/abc123def456/triggers/manual/paths/invoke?api-version=1&sig=SecretSig9876";
const message = { title: "Spend is above your threshold", lines: ["Spend: 1,300 EUR, threshold 1,000 EUR", "Names <script> & co"], url: "https://app.example.test/dashboard", label: "Open the dashboard" };

describe("Webhook host allowlist", () => {
  it("accepts Slack incoming webhooks and Teams Workflows webhooks only", () => {
    expect(channelOf(SLACK)).toBe("slack");
    expect(channelOf(SLACK_WORKFLOW)).toBe("slack");
    expect(channelOf(TEAMS_DEFAULT_PORT)).toBe("teams");
    expect(channelOf(POWER)).toBe("teams");
    expect(channelOf(TEAMS)).toBe("teams");
  });
  it("refuses other hosts, lookalikes, http, credentials, ports, fragments and odd paths", () => {
    for (const bad of [
      "http://hooks.slack.com/services/T1/B2/c3",
      "https://hooks.slack.com.attacker.test/services/T1/B2/c3",
      "https://attacker.test/hooks.slack.com/services/T1/B2/c3",
      "https://hooks.slack.com/api/chat.postMessage",
      "https://hooks.slack.com/services/T1/B2/c3?redirect=https://attacker.test",
      "https://user:pass@hooks.slack.com/services/T1/B2/c3",
      "https://hooks.slack.com:8443/services/T1/B2/c3",
      "https://hooks.slack.com/services/T1/B2/c3#x",
      "https://logic.azure.com/workflows/abc/triggers/manual/paths/invoke",
      "https://evil.logic.azure.com.attacker.test/workflows/abc/triggers/manual/paths/invoke",
      "https://prod-1.westeurope.logic.azure.com/subscriptions/abc",
      "https://outlook.office.com/webhook/abc",
      "https://evil.environment.api.powerplatform.com/other/path",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/services/T1/B2/c3",
      "not a url",
      `${SLACK} `,
    ])
      expect(() => channelOf(bad), bad).toThrow();
  });
  it("never stores a Slack URL as Teams, or the reverse", () => {
    expect(requireChannelUrl("slack", SLACK)).toBe(SLACK);
    expect(() => requireChannelUrl("teams", SLACK)).toThrow(/Slack webhook URL, not a Microsoft Teams one/);
    expect(() => requireChannelUrl("slack", POWER)).toThrow(/Microsoft Teams webhook URL, not a Slack one/);
  });
  it("masks the secret parts and keeps the host recognisable", () => {
    expect(maskWebhook(SLACK)).toBe("https://hooks.slack.com/services/...1234");
    expect(maskWebhook(TEAMS)).toBe("https://prod-12.westeurope.logic.azure.com/workflows/...tSig");
    for (const url of [SLACK, TEAMS, POWER]) {
      const masked = maskWebhook(url);
      expect(masked).not.toContain("SecretToken");
      expect(masked).not.toContain("sig=");
      expect(masked).not.toContain("T0123ABCD");
      expect(masked.length).toBeLessThan(100);
    }
  });
  it("round-trips the URL through the token encryption", () => {
    const key = "a".repeat(64);
    const sealed = sealWebhook(SLACK, key);
    expect(sealed).not.toContain("hooks.slack.com");
    expect(openWebhook(sealed, key)).toBe(SLACK);
    expect(() => openWebhook(sealed, "b".repeat(64))).toThrow();
  });
});

describe("Slack and Teams messages", () => {
  type SlackPayload = { text: string; mrkdwn: boolean; unfurl_links: boolean; unfurl_media: boolean; blocks: { type: string; elements: { type: string; elements: { type: string; text: string; url?: string; style?: { bold: boolean } }[] }[] }[] };
  type Inline = { type: string; text: string; weight?: string; isSubtle?: boolean };
  type Item = { type: string; inlines?: Inline[]; columns?: { items: { inlines: Inline[] }[] }[] };
  type TeamsPayload = { type: string; attachments: { contentType: string; content: { type: string; version: string; body: Item[]; actions: { type: string; title: string; url: string }[] } }[] };
  const runs = (item: Item): string[] => item.inlines?.map((r) => r.text) ?? item.columns!.flatMap((c) => c.items.flatMap((i) => i.inlines.map((r) => r.text)));
  const literal = { ...message, title: "3 new names break the naming convention", context: "Naming *audit* - Meta Ads account act_1 - Demo", facts: [{ label: "Names to fix", value: "24 of 180 checked" }], lines: ["- UK_XMAS_promo-winter-0: phase ~BF~ is `old`", "Names <script> & co"] };

  it("is one rich text message for Slack whose platform text is never formatted, with one link and no unfurls", () => {
    const payload = chatPayload("slack", literal) as SlackPayload;
    expect(payload).toMatchObject({ mrkdwn: false, unfurl_links: false, unfurl_media: false });
    const section = payload.blocks[0].elements[0].elements;
    expect(payload.blocks[0].type).toBe("rich_text");
    expect(section[0]).toEqual({ type: "text", text: literal.title, style: { bold: true } });
    expect(section[1]).toEqual({ type: "text", text: "\nNaming *audit* - Meta Ads account act_1 - Demo\nNames to fix: 24 of 180 checked\n- UK_XMAS_promo-winter-0: phase ~BF~ is `old`\nNames <script> & co\n" });
    expect(section[2]).toEqual({ type: "link", url: literal.url, text: "Open the dashboard" });
    expect(section.filter((e) => e.type === "link")).toHaveLength(1);
    expect(payload.text).toBe("3 new names break the naming convention\nNaming *audit* - Meta Ads account act_1 - Demo\nNames to fix: 24 of 180 checked\n- UK_XMAS_promo-winter-0: phase ~BF~ is `old`\nNames &lt;script&gt; &amp; co\nOpen the dashboard: https://app.example.test/dashboard");
    expect(payload.text).not.toMatch(/<https?:/);
  });
  it("is an Adaptive Card 1.4 for Teams Workflows whose platform text sits in text runs, never in markdown", () => {
    const payload = chatPayload("teams", literal) as TeamsPayload;
    expect(payload.type).toBe("message");
    expect(payload.attachments[0].contentType).toBe("application/vnd.microsoft.card.adaptive");
    const card = payload.attachments[0].content;
    expect(card.type).toBe("AdaptiveCard");
    expect(card.version).toBe("1.4");
    expect(card.body.every((b) => b.type === "RichTextBlock" || b.type === "ColumnSet")).toBe(true);
    expect(JSON.stringify(card.body)).not.toContain('"TextBlock"');
    expect(card.body.map(runs)).toEqual([[literal.title], [literal.context], ["Names to fix", "24 of 180 checked"], [literal.lines[0]], [literal.lines[1]]]);
    expect(card.body[0].inlines![0]).toMatchObject({ type: "TextRun", weight: "Bolder" });
    expect(card.body[1].inlines![0]).toMatchObject({ type: "TextRun", isSubtle: true });
    expect(card.actions).toEqual([{ type: "Action.OpenUrl", title: "Open the dashboard", url: message.url }]);
  });
  it("leaves the link out when the deployment has no public address", () => {
    const { url: _url, ...bare } = literal;
    const slack = chatPayload("slack", bare) as SlackPayload;
    expect(slack.blocks[0].elements[0].elements.some((e) => e.type === "link")).toBe(false);
    expect(slack.text).not.toContain("Open the dashboard");
    expect(chatPayload("teams", bare)).not.toHaveProperty("attachments.0.content.actions");
  });
  it("posts once, never follows a redirect and records refusals and timeouts", async () => {
    const ok = vi.fn(async () => new Response("ok", { status: 200 }));
    expect(await postChat("slack", SLACK, message, ok as unknown as typeof fetch)).toEqual({ ok: true, status: 200, error: null });
    const init = (ok.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const redirect = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://attacker.test" } }));
    expect(await postChat("teams", POWER, message, redirect as unknown as typeof fetch)).toMatchObject({ ok: false, status: 302, error: expect.stringContaining("redirect") });
    expect(redirect).toHaveBeenCalledTimes(1);
    const refused = vi.fn(async () => new Response("invalid_token", { status: 403 }));
    expect(await postChat("slack", SLACK, message, refused as unknown as typeof fetch)).toMatchObject({ ok: false, status: 403, error: "Slack refused the message (HTTP 403: invalid_token)." });
    const timeout = vi.fn(async () => { throw new DOMException("The operation timed out.", "TimeoutError"); });
    expect(await postChat("slack", SLACK, message, timeout as unknown as typeof fetch)).toMatchObject({ ok: false, status: null, error: "Slack did not answer within 5 seconds." });
    const never = vi.fn();
    expect(await postChat("slack", "https://attacker.test/services/T1/B2/c3", message, never as unknown as typeof fetch)).toMatchObject({ ok: false });
    expect(never).not.toHaveBeenCalled();
  });
});

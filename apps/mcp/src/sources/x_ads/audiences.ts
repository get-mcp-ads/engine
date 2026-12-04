import { z } from "zod";
import { XAdsClient, xRateLimited, xRetryAfterSeconds } from "@get-mcp-ads/db/x-ads";
import type { ToolShape } from "../../registry";
import type { XAdsConfig } from "./tools";
import { hashedMembers, memberCounts, toDigests } from "../../audience-members";

type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void };
type Row = Record<string, any>;
const ok = (data: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(data) }], ...(isError ? { isError: true } : {}) });
const xId = z.string().regex(/^[a-zA-Z0-9]+$/).max(64);

export function registerXAudienceMembers(c: Collector, config: XAdsConfig) {
  const api = new XAdsClient(config.accessToken);
  const name = "x_ads_update_custom_audience_users";
  const shape = {
    account_id: xId.describe("X Ads account ID selected in Sources."),
    custom_audience_id: xId.describe("Customer list (CRM) custom audience of this account, from x_ads_create_custom_audience."),
    operation: z.enum(["Update", "Delete"]).default("Update").describe("Update adds these people; Delete removes them."),
    members: hashedMembers("in E.164 with its leading + and country code, for example +33612345678", 2500),
    confirm: z.boolean().default(false).describe("False previews only; true applies this exact change after explicit human confirmation."),
  };
  const schema = z.object(shape).strict();
  c.tool(name, "Add or remove people of an X customer list custom audience from emails and phone numbers (hashed by the server) or their SHA-256 digests, in one batch of at most 2,500. X matches them in 6 to 8 hours and targets the list once it has at least 100 active matched people. Preview by default. Ask the user to approve the exact account, audience and counts before confirm:true.", shape, async (raw) => {
    const a = schema.parse(raw);
    if (!config.allowedAccountIds?.includes(a.account_id)) throw new Error("This X Ads account is not selected.");
    if (!config.scope?.split(" ").includes("ads.write")) throw new Error("Reconnect X Ads with ads.write permission.");
    const people = toDigests(a.members, "e164");
    const counts = memberCounts(people);
    if (!a.confirm) return ok({ applied: false, action: name, account_id: a.account_id, custom_audience_id: a.custom_audience_id, operation: a.operation, ...counts, message: "Preview only. Ask the user to confirm this exact account, audience and count of people; repeat with confirm:true to apply. Digests are sent, never raw emails or phone numbers." });
    const current = await readAudience(api, a.account_id, a.custom_audience_id);
    if (!current || String(current.id) !== a.custom_audience_id) return ok({ applied: false, outcome: "not_applied", error: "This custom audience is not in the selected X Ads account. Nothing was sent." }, true);
    if (current.audience_type !== undefined && current.audience_type !== "CRM") return ok({ applied: false, outcome: "not_applied", error: `Only customer list (CRM) audiences take members; this one is ${current.audience_type}. Nothing was sent.` }, true);
    const body = [{ operation_type: a.operation, params: { users: people.map((m) => ({ ...(m.emailSha256 ? { email: [m.emailSha256] } : {}), ...(m.phoneSha256 ? { phone_number: [m.phoneSha256] } : {}) })) } }];
    let response: Response;
    try {
      response = await fetch(`https://ads-api.x.com/12/accounts/${a.account_id}/custom_audiences/${a.custom_audience_id}/users`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(25_000),
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      return ok({ applied: false, outcome: "unknown", retrySafe: false, error: "X did not answer the members upload; its outcome is unknown. Read the audience size before sending again." }, true);
    }
    if (response.status === 429) { await response.body?.cancel(); return xRateLimited(xRetryAfterSeconds(response.headers)); }
    let data: Row | null = null;
    try { data = JSON.parse((await response.text()).slice(0, 200_000).split(config.accessToken).join("[REDACTED]")); } catch { data = null; }
    if (response.status >= 500 || (response.ok && !data))
      return ok({ applied: false, outcome: "unknown", retrySafe: false, status: response.status, error: "X did not confirm the members upload. Read the audience size before sending again." }, true);
    const errors: Row[] = [...(Array.isArray(data?.errors) ? data!.errors : []), ...(Array.isArray(data?.operation_errors) ? data!.operation_errors.flat() : [])];
    const message = errors.map((e) => String(e?.message ?? e?.code ?? "")).filter(Boolean).join(" ").slice(0, 700);
    if (!response.ok) return ok({ applied: false, outcome: "rejected", status: response.status, error: message || `X refused the members upload (HTTP ${response.status}).`, errors }, true);
    const success = Number(data?.data?.success_count), total = Number(data?.data?.total_count);
    if (errors.length || !Number.isFinite(success) || success !== total || total < 1)
      return ok({ applied: false, outcome: errors.length ? "rejected" : "unknown", retrySafe: false, error: message || "X processed only part of the batch. Read the audience before sending again.", result: data?.data ?? null, errors }, true);
    let audience: Row | undefined;
    try { audience = await readAudience(api, a.account_id, a.custom_audience_id); } catch { audience = undefined; }
    return ok({ applied: true, action: name, account_id: a.account_id, custom_audience_id: a.custom_audience_id, operation: a.operation, ...counts, result: { success_count: success, total_count: total },
      audience: audience ? { id: audience.id, name: audience.name, audience_type: audience.audience_type, targetable: audience.targetable, reasons_not_targetable: audience.reasons_not_targetable, audience_size: audience.audience_size } : null,
      note: "X matches members in batches every 6 to 8 hours; targetable stays false until then and below 100 active matched people." });
  });
}

async function readAudience(api: XAdsClient, account: string, audience: string): Promise<Row | undefined> {
  const result = await api.call("get_custom_audience", { account_id: account, custom_audience_id: audience });
  if (result.isError) return undefined;
  try { return JSON.parse(result.content[0]?.text ?? "").data; } catch { return undefined; }
}

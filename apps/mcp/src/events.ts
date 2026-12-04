import { appUrl } from "./urls";
import { SELF_HOSTED_PLAN } from "@get-mcp-ads/db/plans";
import { alertSummary, type AlertConfig, type AlertResult } from "@get-mcp-ads/data/alerts";
import { tokenWorkspaceAccess, type WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { PLANS } from "@get-mcp-ads/db/plans";
import { erasePluginData } from "@get-mcp-ads/db/plugin-data";
import { canUseAlerts } from "./alert-tools";
import { ensureChatgptSchema } from "./chatgpt-schema";
import { decryptToken, encryptToken } from "./crypto";
import type { Sql } from "./db";
import { launchView } from "./launcher/engine";
import { launchStore } from "./launcher/store";
import { canonicalJson } from "./mrtr";
import { PLATFORM_SPECS } from "./registry";
import type { BoundAccount, Env } from "./types";

type Row = Record<string, unknown>;

export class EventError extends Error {
  constructor(readonly code: number, message: string, readonly data?: Row) { super(message); }
}

export const EVENT_ERRORS = {
  invalidParams: -32602,
  notFound: -32011,
  forbidden: -32012,
  resourceExhausted: -32013,
  unsupported: -32014,
  callbackEndpoint: -32015,
} as const;

const PLATFORM_KEYS = Object.keys(PLATFORM_SPECS);
const MAX_SUBSCRIPTIONS_PER_PRINCIPAL = 50;
const DEFAULT_TTL_MS = 7 * 24 * 3600 * 1000;
const MIN_TTL_MS = 3600 * 1000;
const MAX_TTL_MS = 7 * 24 * 3600 * 1000;
const VERIFICATION_TTL_MS = 7 * 24 * 3600 * 1000;
const ROTATION_GRACE_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_ATTEMPTS = 6;
const RETRY_WINDOW_MS = 24 * 3600 * 1000;

const nullable = (type: string) => ({ type: [type, "null"] });

export const EVENT_DEFINITIONS = [
  {
    name: "alert.triggered",
    description:
      "A Get MCP Ads alert rule crossed its threshold on a selected ad account. Alerts are checked hourly. " +
      "To watch a new condition, create it first with prepare_alert and start_alert, then subscribe with its alert_id. " +
      "Filter by alert, client workspace, platform or ad account. Set include_resolved to also receive the return to normal. " +
      "The payload carries the observed value, the threshold and the breaching entities; use the read tools for more detail.",
    delivery: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {
        alert_id: { type: "string", description: "Alert rule ID from list_alerts or start_alert. Omit to receive every alert this connection can see." },
        workspace_id: { type: "string", description: "Client workspace ID from list_workspaces." },
        platform: { type: "string", enum: PLATFORM_KEYS, description: "Only alerts on this advertising source." },
        account_id: { type: "string", description: "Only alerts on this ad account ID." },
        include_resolved: { type: "boolean", description: "Also deliver when an alert returns to normal. Default false." },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        alert_id: { type: "string" },
        alert_name: { type: "string" },
        kind: { type: "string", enum: ["triggered", "resolved"] },
        workspace_id: { type: "string" },
        platform: { type: "string" },
        account_id: { type: "string" },
        metric: { type: "string" },
        condition: { type: "string" },
        observed_value: nullable("number"),
        threshold: nullable("number"),
        reference_value: nullable("number"),
        currency: nullable("string"),
        period: {
          type: ["object", "null"],
          properties: { since: { type: "string" }, until: { type: "string" } },
          required: ["since", "until"],
          additionalProperties: false,
        },
        breaching_entities: {
          type: "array",
          maxItems: 10,
          items: {
            type: "object",
            properties: { id: { type: "string" }, name: { type: "string" }, value: nullable("number") },
            required: ["id", "name", "value"],
            additionalProperties: false,
          },
        },
        url: nullable("string"),
      },
      required: ["alert_id", "alert_name", "kind", "workspace_id", "platform", "account_id", "metric", "condition", "observed_value", "threshold", "reference_value", "currency", "period", "breaching_entities", "url"],
      additionalProperties: false,
    },
  },
  {
    name: "launch.status_changed",
    description:
      "A Campaign Launcher proposal you approved reached a final state: objects created (paused unless activation was approved), " +
      "activation submitted, needs attention after a provider refusal or an uncertain step, or cancelled. " +
      "Filter by launch or client workspace. Open it with open_campaign_launch before acting.",
    delivery: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {
        launch_id: { type: "string", description: "Launch ID from prepare_campaign_launch or list_campaign_launches." },
        workspace_id: { type: "string", description: "Client workspace ID from list_workspaces." },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        launch_id: { type: "string" },
        title: { type: "string" },
        status: { type: "string", enum: ["created_paused", "completed", "activation_submitted", "needs_attention", "cancelled"] },
        workspace_id: { type: "string" },
        platforms: { type: "array", items: { type: "string" } },
        succeeded_steps: { type: "integer" },
        total_steps: { type: "integer" },
        attention_steps: { type: "integer" },
      },
      required: ["launch_id", "title", "status", "workspace_id", "platforms", "succeeded_steps", "total_steps", "attention_steps"],
      additionalProperties: false,
    },
  },
  {
    name: "sheet_export.run_finished",
    description:
      "A Google Sheets export run finished: rows written, or failed with a reason. Covers scheduled hourly, daily and weekly refreshes as well as manual runs. " +
      "Filter by export or client workspace; set only_failures to hear only about failed runs. Open it with open_sheet_export before changing anything.",
    delivery: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {
        export_id: { type: "string", description: "Export ID from list_sheet_exports." },
        workspace_id: { type: "string", description: "Client workspace ID from list_workspaces." },
        only_failures: { type: "boolean", description: "Deliver only failed or blocked runs. Default false." },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        export_id: { type: "string" },
        title: { type: "string" },
        state: { type: "string", enum: ["succeeded", "failed", "blocked", "cancelled"] },
        workspace_id: { type: "string" },
        rows: nullable("integer"),
        error: nullable("string"),
        spreadsheet_url: nullable("string"),
      },
      required: ["export_id", "title", "state", "workspace_id", "rows", "error", "spreadsheet_url"],
      additionalProperties: false,
    },
  },
  {
    name: "ad_rotation.ready",
    description:
      "A weekly ad rotation proposal is ready: the ad sets of a Meta ad account near or at their 50 ads, and the ads proposed to archive. " +
      "Weekly proposals are set up with prepare_ad_rotation (weekly) and never archive anything by themselves. " +
      "Filter by client workspace or ad account. Open it with get_ad_rotation and ask the person before apply_ad_rotation.",
    delivery: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", description: "Client workspace ID from list_workspaces." },
        account_id: { type: "string", description: "Meta ad account (act_…)." },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        rotation_id: { type: "string" },
        workspace_id: { type: "string" },
        platform: { type: "string" },
        account_id: { type: "string" },
        ad_sets: { type: "integer" },
        full_ad_sets: { type: "integer" },
        ads_to_archive: { type: "integer" },
      },
      required: ["rotation_id", "workspace_id", "platform", "account_id", "ad_sets", "full_ad_sets", "ads_to_archive"],
      additionalProperties: false,
    },
  },
] as const;

export type EventName = (typeof EVENT_DEFINITIONS)[number]["name"];
const FINAL_LAUNCH_STATES = new Set(["created_paused", "completed", "activation_submitted", "needs_attention", "cancelled"]);

function ms(value: unknown): number {
  return value instanceof Date ? value.getTime() : Date.parse(String(value));
}

function record(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
}

export function principalKey(account: BoundAccount): string {
  return `${account.orgId}:${account.userId ?? account.clerkUserId}:${account.clientId ?? "unknown-client"}`;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function subscriptionId(principal: string, url: string, name: string, args: Row): Promise<string> {
  return `sub_${(await sha256Hex(`${principal}\n${url}\n${name}\n${canonicalJson(args)}`)).slice(0, 32)}`;
}

export async function listEvents(sql: Sql | null, account: BoundAccount): Promise<{ events: Row[] }> {
  if (!sql || account.dev) return { events: [] };
  const events: Row[] = [];
  if (await canUseAlerts(sql, account)) events.push(EVENT_DEFINITIONS[0]);
  if (PLANS[account.plan]?.writes) events.push(EVENT_DEFINITIONS[1]);
  if (await hasSheetExports(sql, account)) events.push(EVENT_DEFINITIONS[2]);
  return { events };
}

async function hasSheetExports(sql: Sql, account: BoundAccount): Promise<boolean> {
  const scope = (account.workspaces ?? []).map((w) => w.id);
  if (!scope.length) return false;
  try {
    const [row] = await sql`SELECT 1 AS present FROM data_sheet_exports
      WHERE org_id::text = ${account.orgId} AND workspace_id::text = ANY(${scope}::text[]) AND state <> 'archived' LIMIT 1` as Row[];
    return Boolean(row);
  } catch {
    return false;
  }
}

function validateArguments(name: EventName, raw: unknown, account: BoundAccount): Row {
  const args = raw === undefined || raw === null ? {} : record(raw);
  if (!args) throw new EventError(EVENT_ERRORS.invalidParams, "arguments must be an object.");
  const definition = EVENT_DEFINITIONS.find((e) => e.name === name)!;
  const allowed = Object.keys(definition.inputSchema.properties);
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) throw new EventError(EVENT_ERRORS.invalidParams, `Unknown argument "${key}" for ${name}.`);
  }
  for (const key of ["alert_id", "workspace_id", "account_id", "launch_id", "export_id"]) {
    if (args[key] !== undefined && (typeof args[key] !== "string" || !(args[key] as string).trim() || (args[key] as string).length > 200)) {
      throw new EventError(EVENT_ERRORS.invalidParams, `${key} must be a non-empty string.`);
    }
  }
  if (args.platform !== undefined && (typeof args.platform !== "string" || !PLATFORM_KEYS.includes(args.platform))) {
    throw new EventError(EVENT_ERRORS.invalidParams, `platform must be one of ${PLATFORM_KEYS.join(", ")}.`);
  }
  for (const key of ["include_resolved", "only_failures"]) {
    if (args[key] !== undefined && typeof args[key] !== "boolean") throw new EventError(EVENT_ERRORS.invalidParams, `${key} must be true or false.`);
  }
  if (typeof args.workspace_id === "string" && account.workspaces && !account.workspaces.some((w) => w.id === args.workspace_id)) {
    throw new EventError(EVENT_ERRORS.forbidden, "This workspace is not authorized for this connection.");
  }
  return args;
}

function ipv4Private(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

function ipv6Private(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v === "::" || v === "::1") return true;
  if (v.startsWith("::ffff:")) return ipv4Private(v.slice(7));
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v) || v.startsWith("2001:db8") || v.startsWith("64:ff9b");
}

export function checkCallbackUrl(value: unknown): URL {
  if (typeof value !== "string" || value.length > 2048) throw new EventError(EVENT_ERRORS.invalidParams, "delivery.url must be an HTTPS URL.");
  let url: URL;
  try { url = new URL(value); } catch { throw new EventError(EVENT_ERRORS.invalidParams, "delivery.url must be an HTTPS URL."); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new EventError(EVENT_ERRORS.invalidParams, "delivery.url must be an HTTPS URL without credentials or fragment.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".") && !host.includes(":")) {
    throw new EventError(EVENT_ERRORS.invalidParams, "delivery.url must point to a public host.");
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) ? ipv4Private(host) : host.includes(":") ? ipv6Private(host) : false) {
    throw new EventError(EVENT_ERRORS.invalidParams, "delivery.url must point to a public address.");
  }
  return url;
}

export type Resolver = (host: string) => Promise<string[]>;

export const dohResolver: Resolver = async (host) => {
  const answers: string[] = [];
  for (const type of ["A", "AAAA"]) {
    const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error("dns_failed");
    const body = await response.json() as { Answer?: { type: number; data: string }[] };
    for (const answer of body.Answer ?? []) if (answer.type === 1 || answer.type === 28) answers.push(answer.data);
  }
  return answers;
};

async function assertPublicDestination(url: URL, resolve: Resolver): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) return;
  let addresses: string[];
  try { addresses = await resolve(host); } catch { throw new EventError(EVENT_ERRORS.callbackEndpoint, "The callback host could not be resolved.", { reason: "connection_refused" }); }
  if (!addresses.length) throw new EventError(EVENT_ERRORS.callbackEndpoint, "The callback host has no address.", { reason: "connection_refused" });
  if (addresses.some((ip) => ip.includes(":") ? ipv6Private(ip) : ipv4Private(ip))) {
    throw new EventError(EVENT_ERRORS.invalidParams, "delivery.url resolves to a non-public address.");
  }
}

export function secretBytes(secret: unknown): Uint8Array | null {
  if (typeof secret !== "string" || !secret.startsWith("whsec_")) return null;
  const encoded = secret.slice(6);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  try {
    const binary = atob(encoded);
    if (binary.length < 24 || binary.length > 64) return null;
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function signWebhook(key: Uint8Array, id: string, timestamp: number, body: string): Promise<string> {
  const hmac = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", hmac, new TextEncoder().encode(`${id}.${timestamp}.${body}`)));
  let binary = "";
  for (const byte of signature) binary += String.fromCharCode(byte);
  return `v1,${btoa(binary)}`;
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

type FailureReason = "connection_refused" | "timeout" | "tls_error" | "http_4xx" | "http_5xx" | "challenge_failed";

function reasonOf(error: unknown): FailureReason {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (/timeout|timed out|abort/i.test(text)) return "timeout";
  if (/tls|ssl|certificate/i.test(text)) return "tls_error";
  return "connection_refused";
}

export type Poster = (url: string, init: RequestInit) => Promise<Response>;
const defaultPoster: Poster = (url, init) => fetch(url, init);

type SignedPost = { url: URL; id: string; body: string; keys: Uint8Array[]; subscriptionId: string };

async function signedPost(post: Poster, request: SignedPost): Promise<Response> {
  const timestamp = Math.floor(Date.now() / 1000);
  const signatures = await Promise.all(request.keys.map((key) => signWebhook(key, request.id, timestamp, request.body)));
  return post(request.url.toString(), {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
    headers: {
      "content-type": "application/json",
      "webhook-id": request.id,
      "webhook-timestamp": String(timestamp),
      "webhook-signature": signatures.join(" "),
      "x-mcp-subscription-id": request.subscriptionId,
      "user-agent": "GetMCPAds-Events/1.0",
    },
    body: request.body,
  });
}

function randomToken(bytes = 24): string {
  const value = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(value, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyCallback(url: URL, key: Uint8Array, id: string, post: Poster): Promise<void> {
  const challenge = randomToken();
  let response: Response;
  try {
    response = await signedPost(post, { url, id: `msg_verification_${randomToken(8)}`, body: JSON.stringify({ type: "verification", challenge }), keys: [key], subscriptionId: id });
  } catch (error) {
    const reason = reasonOf(error);
    throw new EventError(EVENT_ERRORS.callbackEndpoint, "The callback endpoint could not be reached.", { reason });
  }
  if (response.status >= 500) throw new EventError(EVENT_ERRORS.callbackEndpoint, "The callback endpoint failed verification.", { reason: "http_5xx" });
  if (response.status < 200 || response.status >= 300) throw new EventError(EVENT_ERRORS.callbackEndpoint, "The callback endpoint failed verification.", { reason: "http_4xx" });
  let echoed = "";
  try { echoed = String((await response.json() as Row).challenge ?? ""); } catch { /* compared below */ }
  if (!constantTimeEqual(echoed, challenge)) throw new EventError(EVENT_ERRORS.callbackEndpoint, "The callback endpoint did not echo the challenge.", { reason: "challenge_failed" });
}

export type SubscribeDeps = { post?: Poster; resolve?: Resolver; now?: () => number };

function eventNameOf(value: unknown): EventName {
  if (typeof value !== "string" || !EVENT_DEFINITIONS.some((e) => e.name === value)) {
    throw new EventError(EVENT_ERRORS.notFound, `Unknown event "${String(value)}".`, { kind: "event" });
  }
  return value as EventName;
}

export async function subscribeEvent(sql: Sql | null, account: BoundAccount, env: Env, params: Row, deps: SubscribeDeps = {}) {
  if (!sql || account.dev || !account.clientId) throw new EventError(EVENT_ERRORS.forbidden, "Event subscriptions require an OAuth connection to Get MCP Ads.");
  if (!env.TOKEN_ENCRYPTION_KEY) throw new EventError(EVENT_ERRORS.unsupported, "Event subscriptions are not configured on this deployment.", { feature: "events" });
  const name = eventNameOf(params.name);
  const available = (await listEvents(sql, account)).events.some((e) => e.name === name);
  if (!available) throw new EventError(EVENT_ERRORS.forbidden, `${name} is not available on this plan or role.`);
  const args = validateArguments(name, params.arguments, account);
  const delivery = record(params.delivery);
  if (!delivery || (delivery.mode !== undefined && delivery.mode !== "webhook")) {
    throw new EventError(EVENT_ERRORS.unsupported, "Only webhook delivery is supported.", { feature: "deliveryMode", value: delivery?.mode ?? null });
  }
  const url = checkCallbackUrl(delivery.url);
  const key = secretBytes(delivery.secret);
  if (!key) throw new EventError(EVENT_ERRORS.invalidParams, "delivery.secret must be whsec_ followed by base64 of 24 to 64 bytes.");
  if (!await ensureChatgptSchema(sql)) throw new EventError(-32603, "Event storage is temporarily unavailable. Retry shortly.");

  const now = deps.now?.() ?? Date.now();
  const principal = principalKey(account);
  const id = await subscriptionId(principal, url.toString(), name, args);
  const requested = params.ttlMs;
  const ttl = typeof requested === "number" && Number.isFinite(requested) ? Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, requested)) : DEFAULT_TTL_MS;
  const refreshBefore = new Date(now + ttl).toISOString();

  const [existing] = await sql`SELECT id, secret_ciphertext, deleted_at FROM mcp_event_subscriptions WHERE id = ${id} LIMIT 1` as Row[];
  if (!existing || existing.deleted_at) {
    const [{ count }] = await sql`SELECT count(*)::int AS count FROM mcp_event_subscriptions
      WHERE org_id = ${account.orgId} AND user_id = ${account.userId ?? account.clerkUserId} AND client_id = ${account.clientId}
        AND deleted_at IS NULL AND (refresh_before IS NULL OR refresh_before > now())` as { count: number }[];
    if (count >= MAX_SUBSCRIPTIONS_PER_PRINCIPAL) {
      throw new EventError(EVENT_ERRORS.resourceExhausted, "Too many active event subscriptions on this connection.", { limit: "subscriptions", max: MAX_SUBSCRIPTIONS_PER_PRINCIPAL });
    }
  }

  const [verified] = await sql`SELECT verified_at FROM mcp_event_verifications
    WHERE principal = ${principal} AND callback_url = ${url.toString()} AND verified_at > ${new Date(now - VERIFICATION_TTL_MS).toISOString()}::timestamptz LIMIT 1` as Row[];
  if (!verified) {
    await assertPublicDestination(url, deps.resolve ?? dohResolver);
    await verifyCallback(url, key, id, deps.post ?? defaultPoster);
    await sql`INSERT INTO mcp_event_verifications (principal, callback_url, verified_at) VALUES (${principal}, ${url.toString()}, now())
      ON CONFLICT (principal, callback_url) DO UPDATE SET verified_at = now()`;
  }

  const ciphertext = await encryptToken(String(delivery.secret), env.TOKEN_ENCRYPTION_KEY);
  let rotated = false;
  if (existing && !existing.deleted_at) {
    try { rotated = await decryptToken(String(existing.secret_ciphertext), env.TOKEN_ENCRYPTION_KEY) !== delivery.secret; } catch { rotated = true; }
  }
  const workspaceIds = typeof args.workspace_id === "string" ? [args.workspace_id] : (account.workspaces ?? []).map((w) => w.id);
  await sql`
    INSERT INTO mcp_event_subscriptions (id, org_id, user_id, client_id, workspace_ids, event_name, arguments, arguments_key, callback_url,
      secret_ciphertext, refresh_before, watermark, active, created_at, updated_at)
    VALUES (${id}, ${account.orgId}, ${account.userId ?? account.clerkUserId}, ${account.clientId}, ${workspaceIds}::text[], ${name},
      ${JSON.stringify(args)}::jsonb, ${canonicalJson(args)}, ${url.toString()}, ${ciphertext}, ${refreshBefore}::timestamptz, now(), true, now(), now())
    ON CONFLICT (id) DO UPDATE SET
      previous_secret_ciphertext = CASE WHEN ${rotated} AND mcp_event_subscriptions.deleted_at IS NULL THEN mcp_event_subscriptions.secret_ciphertext ELSE mcp_event_subscriptions.previous_secret_ciphertext END,
      previous_secret_until = CASE WHEN ${rotated} AND mcp_event_subscriptions.deleted_at IS NULL THEN now() + ${`${ROTATION_GRACE_MS} milliseconds`}::interval ELSE mcp_event_subscriptions.previous_secret_until END,
      secret_ciphertext = EXCLUDED.secret_ciphertext,
      workspace_ids = EXCLUDED.workspace_ids,
      refresh_before = EXCLUDED.refresh_before,
      watermark = CASE WHEN mcp_event_subscriptions.deleted_at IS NULL THEN mcp_event_subscriptions.watermark ELSE now() END,
      active = true, failed_since = NULL, deleted_at = NULL, updated_at = now()`;

  const [status] = await sql`SELECT active, last_delivery_at, last_error FROM mcp_event_subscriptions WHERE id = ${id}` as Row[];
  return {
    id,
    refreshBefore,
    cursor: null,
    truncated: false,
    ...(existing && !existing.deleted_at ? {
      deliveryStatus: {
        active: true,
        lastDeliveryAt: status?.last_delivery_at ? new Date(String(status.last_delivery_at)).toISOString() : null,
        lastError: typeof status?.last_error === "string" ? status.last_error : null,
      },
    } : {}),
  };
}

export async function unsubscribeEvent(sql: Sql | null, account: BoundAccount, params: Row) {
  if (!sql || account.dev || !account.clientId) throw new EventError(EVENT_ERRORS.forbidden, "Event subscriptions require an OAuth connection to Get MCP Ads.");
  const name = eventNameOf(params.name);
  const args = validateArguments(name, params.arguments, account);
  const delivery = record(params.delivery);
  const url = checkCallbackUrl(delivery?.url);
  if (!await ensureChatgptSchema(sql)) throw new EventError(-32603, "Event storage is temporarily unavailable. Retry shortly.");
  await dropSubscription(sql, await subscriptionId(principalKey(account), url.toString(), name, args));
  return {};
}

type Subscription = {
  id: string;
  org_id: string;
  user_id: string;
  client_id: string;
  workspace_ids: string[] | null;
  event_name: EventName;
  arguments: Row;
  callback_url: string;
  secret_ciphertext: string;
  previous_secret_ciphertext: string | null;
  previous_secret_until: string | null;
  watermark: string;
  created_at: string;
};

export type EventOccurrence = { eventId: string; name: EventName; timestamp: string; data: Row };

export async function liveOwner(sql: Sql, sub: Pick<Subscription, "org_id" | "user_id" | "client_id" | "workspace_ids">): Promise<BoundAccount | null> {
  const [token] = await sql`
    SELECT t.workspace_ids, to_jsonb(t)->>'all_workspaces' AS all_workspaces, t.workspace_id, o.plan, o.created_at, u.clerk_user_id
    FROM mcp_tokens t JOIN orgs o ON o.id = t.org_id JOIN users u ON u.id = t.user_id
    WHERE t.org_id::text = ${sub.org_id} AND t.user_id::text = ${sub.user_id} AND t.client_id = ${sub.client_id}
      AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now() OR t.refresh_token_hash IS NOT NULL)
    ORDER BY t.created_at DESC LIMIT 1` as Row[];
  if (!token) return null;
  let grants: { id: string; name: string; permission: "read" | "write" }[];
  try {
    const raw = await tokenWorkspaceAccess(sql as unknown as WorkspaceSql, {
      org_id: sub.org_id, user_id: sub.user_id, workspace_id: String(token.workspace_id),
      workspace_ids: Array.isArray(token.workspace_ids) ? (token.workspace_ids as string[]) : null,
      all_workspaces: token.all_workspaces as string | null,
    });
    grants = raw.filter(Boolean).map((w) => ({ id: w.id, name: w.name, permission: w.permission as "read" | "write" }));
  } catch {
    return null;
  }
  const scoped = sub.workspace_ids?.length ? grants.filter((w) => sub.workspace_ids!.includes(w.id)) : grants;
  if (!scoped.length) return null;
  return {
    orgId: sub.org_id,
    userId: sub.user_id,
    clerkUserId: String(token.clerk_user_id),
    clientId: sub.client_id,
    plan: SELF_HOSTED_PLAN,
    orgCreatedAt: String(token.created_at),
    dev: false,
    workspaces: scoped,
    workspaceId: scoped.length === 1 ? scoped[0].id : undefined,
  };
}

function alertPeriod(result: AlertResult | undefined) {
  const window = result?.current?.window as { since?: string; until?: string } | undefined;
  return window?.since && window?.until ? { since: window.since, until: window.until } : null;
}

async function alertOccurrences(sql: Sql, sub: Subscription, owner: BoundAccount, env: Env = {}): Promise<EventOccurrence[]> {
  const args = sub.arguments;
  const workspaces = (owner.workspaces ?? []).map((w) => w.id);
  if (!workspaces.length || !await canUseAlerts(sql, owner)) return [];
  const since = new Date(Math.max(ms(sub.created_at), ms(sub.watermark) - 15 * 60_000, Date.now() - 2 * 86_400_000)).toISOString();
  const rows = await sql`
    SELECT i.id, i.kind, i.created_at, i.evidence, r.id AS rule_id, r.workspace_id, r.config
    FROM alert_incidents i JOIN alert_rules r ON r.id = i.rule_id
    WHERE r.org_id::text = ${sub.org_id} AND r.workspace_id::text = ANY(${workspaces}::text[])
      AND i.created_at > ${since}::timestamptz AND i.created_at <= now()
      AND (${typeof args.alert_id === "string" ? args.alert_id : null}::text IS NULL OR r.id::text = ${typeof args.alert_id === "string" ? args.alert_id : null})
    ORDER BY i.created_at ASC LIMIT 200` as Row[];
  const out: EventOccurrence[] = [];
  for (const row of rows) {
    const config = (record(record(row.evidence)?.config) ?? record(row.config) ?? {}) as unknown as AlertConfig;
    const result = record(record(row.evidence)?.result) as unknown as AlertResult | undefined;
    const kind = row.kind === "resolved" ? "resolved" : "triggered";
    if (kind === "resolved" && args.include_resolved !== true) continue;
    if (typeof args.workspace_id === "string" && String(row.workspace_id) !== args.workspace_id) continue;
    if (typeof args.platform === "string" && config.source !== args.platform) continue;
    if (typeof args.account_id === "string" && String(config.account_id ?? "") !== args.account_id) continue;
    let condition = "";
    try { condition = alertSummary(config); } catch { condition = `${config.metric ?? "metric"} ${config.comparison ?? ""} ${config.threshold ?? ""}`.trim(); }
    const entities = (result?.entities ?? []).filter((e) => e.state === "breach").slice(0, 10)
      .map((e) => ({ id: String(e.id), name: String(e.name ?? e.id).slice(0, 300), value: typeof e.value === "number" ? e.value : null }));
    const data = {
      alert_id: String(row.rule_id),
      alert_name: String((config as unknown as Row).name ?? "Alert").slice(0, 200),
      kind,
      workspace_id: String(row.workspace_id),
      platform: String(config.source ?? ""),
      account_id: String(config.account_id ?? ""),
      metric: String(config.metric ?? ""),
      condition: condition.slice(0, 600),
      observed_value: typeof result?.value === "number" ? result.value : null,
      threshold: typeof result?.threshold === "number" ? result.threshold : null,
      reference_value: typeof result?.reference === "number" ? result.reference : null,
      currency: typeof result?.current?.currency === "string" && result.current.currency ? result.current.currency : null,
      period: alertPeriod(result),
      breaching_entities: entities,
      url: appUrl(env, `/dashboard`) ?? null,
    };
    out.push({ eventId: `evt_alert_${String(row.id)}`, name: "alert.triggered", timestamp: new Date(String(row.created_at)).toISOString(), data });
  }
  return out;
}

async function launchOccurrences(sql: Sql, sub: Subscription, owner: BoundAccount): Promise<EventOccurrence[]> {
  const args = sub.arguments;
  const workspaces = (owner.workspaces ?? []).map((w) => w.id);
  const since = new Date(Math.max(ms(sub.created_at), ms(sub.watermark) - 15 * 60_000, Date.now() - 2 * 86_400_000)).toISOString();
  const rows = await sql`
    SELECT id, workspace_id, updated_at FROM campaign_launches
    WHERE org_id::text = ${sub.org_id} AND clerk_user_id = ${owner.clerkUserId} AND workspace_id::text = ANY(${workspaces}::text[])
      AND approved_at IS NOT NULL AND updated_at > ${since}::timestamptz
      AND (${typeof args.launch_id === "string" ? args.launch_id : null}::text IS NULL OR id::text = ${typeof args.launch_id === "string" ? args.launch_id : null})
    ORDER BY updated_at ASC LIMIT 50` as Row[];
  const out: EventOccurrence[] = [];
  for (const row of rows) {
    const workspaceId = String(row.workspace_id);
    if (typeof args.workspace_id === "string" && workspaceId !== args.workspace_id) continue;
    try {
      const launch = await launchStore(sql, { ...owner, workspaceId, workspaces: owner.workspaces?.filter((w) => w.id === workspaceId) }).read(String(row.id));
      const view = launchView(launch);
      if (!FINAL_LAUNCH_STATES.has(view.status)) continue;
      const steps = view.targets.flatMap((t) => t.steps as { status?: string }[]);
      out.push({
        eventId: `evt_launch_${view.id}_${view.revision}_${view.status}`,
        name: "launch.status_changed",
        timestamp: new Date(String(row.updated_at)).toISOString(),
        data: {
          launch_id: view.id,
          title: String(view.title ?? "Campaign launch").slice(0, 200),
          status: view.status,
          workspace_id: workspaceId,
          platforms: [...new Set(view.targets.map((t) => t.platform))],
          succeeded_steps: steps.filter((s) => s.status === "succeeded").length,
          total_steps: steps.length,
          attention_steps: steps.filter((s) => s.status === "unknown" || s.status === "blocked").length,
        },
      });
    } catch {
    }
  }
  return out;
}

async function exportOccurrences(sql: Sql, sub: Subscription, owner: BoundAccount): Promise<EventOccurrence[]> {
  const args = sub.arguments;
  const workspaces = (owner.workspaces ?? []).map((w) => w.id);
  if (!workspaces.length) return [];
  const since = new Date(Math.max(ms(sub.created_at), ms(sub.watermark) - 15 * 60_000, Date.now() - 2 * 86_400_000)).toISOString();
  const exportId = typeof args.export_id === "string" ? args.export_id : null;
  const rows = await sql`
    SELECT j.id, j.state, j.row_count, j.finished_at, j.error_message, e.id AS export_id, e.workspace_id, e.config, e.spreadsheet_id
    FROM data_jobs j JOIN data_sheet_exports e ON e.id = j.sheet_export_id AND e.org_id = j.org_id
    WHERE e.org_id::text = ${sub.org_id} AND e.workspace_id::text = ANY(${workspaces}::text[])
      AND j.state IN ('succeeded','failed','blocked','cancelled') AND j.finished_at > ${since}::timestamptz
      AND (${exportId}::text IS NULL OR e.id::text = ${exportId})
    ORDER BY j.finished_at ASC LIMIT 100` as Row[];
  const out: EventOccurrence[] = [];
  for (const row of rows) {
    const state = String(row.state);
    if (args.only_failures === true && state === "succeeded") continue;
    if (typeof args.workspace_id === "string" && String(row.workspace_id) !== args.workspace_id) continue;
    const config = (record(row.config) ?? {}) as Row;
    out.push({
      eventId: `evt_export_${String(row.id)}`,
      name: "sheet_export.run_finished",
      timestamp: new Date(String(row.finished_at)).toISOString(),
      data: {
        export_id: String(row.export_id),
        title: String(config.title ?? config.name ?? "Google Sheets export").slice(0, 200),
        state,
        workspace_id: String(row.workspace_id),
        rows: row.row_count === null || row.row_count === undefined ? null : Number(row.row_count),
        error: typeof row.error_message === "string" && row.error_message ? row.error_message.slice(0, 500) : null,
        spreadsheet_url: typeof row.spreadsheet_id === "string" && row.spreadsheet_id ? `https://docs.google.com/spreadsheets/d/${row.spreadsheet_id}` : null,
      },
    });
  }
  return out;
}

async function rotationOccurrences(sql: Sql, sub: Subscription, owner: BoundAccount): Promise<EventOccurrence[]> {
  const args = sub.arguments;
  const workspaces = (owner.workspaces ?? []).map((w) => w.id);
  if (!workspaces.length) return [];
  const since = new Date(Math.max(ms(sub.created_at), ms(sub.watermark) - 15 * 60_000, Date.now() - 2 * 86_400_000)).toISOString();
  let rows: Row[];
  try {
    rows = await sql`
      SELECT id, workspace_id, platform, account_id, created_at, proposal->'totals' AS totals FROM ad_rotations
      WHERE org_id = ${sub.org_id} AND workspace_id = ANY(${workspaces}::text[]) AND request_id IS NULL AND created_at > ${since}::timestamptz
      ORDER BY created_at ASC LIMIT 100` as Row[];
  } catch {
    return [];
  }
  const out: EventOccurrence[] = [];
  for (const row of rows) {
    const totals = record(row.totals) ?? {};
    if (typeof args.workspace_id === "string" && String(row.workspace_id) !== args.workspace_id) continue;
    if (typeof args.account_id === "string" && String(row.account_id) !== `act_${args.account_id.replace(/^act_/, "")}`) continue;
    if (!Number(totals.toArchive)) continue;
    out.push({
      eventId: `evt_rotation_${String(row.id)}`,
      name: "ad_rotation.ready",
      timestamp: new Date(String(row.created_at)).toISOString(),
      data: {
        rotation_id: String(row.id), workspace_id: String(row.workspace_id), platform: String(row.platform), account_id: String(row.account_id),
        ad_sets: Number(totals.adSets ?? 0), full_ad_sets: Number(totals.full ?? 0), ads_to_archive: Number(totals.toArchive ?? 0),
      },
    });
  }
  return out;
}

export function eventBody(event: EventOccurrence): string {
  return JSON.stringify({ eventId: event.eventId, name: event.name, timestamp: event.timestamp, data: event.data, cursor: null });
}

function backoffMs(attempts: number): number {
  return [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000, 60 * 60_000, 2 * 3600_000][Math.min(attempts, 5)];
}

export type SweepDeps = { post?: Poster; resolve?: Resolver };

async function dropSubscription(sql: Sql, id: string): Promise<void> {
  await sql`WITH gone AS (DELETE FROM mcp_event_subscriptions WHERE id = ${id} RETURNING id)
    DELETE FROM mcp_event_deliveries WHERE subscription_id IN (SELECT id FROM gone)`;
}

async function dropUnreachable(sql: Sql, sub: Pick<Subscription, "id" | "org_id" | "user_id" | "client_id">): Promise<void> {
  const [live] = await sql`SELECT 1 FROM mcp_tokens t JOIN memberships m ON m.org_id = t.org_id AND m.user_id = t.user_id
    WHERE t.org_id::text = ${sub.org_id} AND t.user_id::text = ${sub.user_id} AND t.client_id = ${sub.client_id}
      AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now() OR t.refresh_token_hash IS NOT NULL) LIMIT 1` as Row[];
  if (live) await dropSubscription(sql, sub.id);
  else await erasePluginData(sql as unknown as WorkspaceSql, { orgId: sub.org_id, userId: sub.user_id, clientId: sub.client_id });
}

export async function sweepEvents(sql: Sql, env: Env, deps: SweepDeps = {}) {
  if (!env.TOKEN_ENCRYPTION_KEY || !await ensureChatgptSchema(sql)) return { produced: 0, delivered: 0, failed: 0 };
  await sql`WITH gone AS (DELETE FROM mcp_event_subscriptions WHERE refresh_before IS NOT NULL AND refresh_before < now() RETURNING id)
    DELETE FROM mcp_event_deliveries WHERE subscription_id IN (SELECT id FROM gone)`;
  const subscriptions = await sql`SELECT * FROM mcp_event_subscriptions WHERE deleted_at IS NULL ORDER BY updated_at ASC LIMIT 500` as unknown as Subscription[];
  let produced = 0;
  const owners = new Map<string, BoundAccount | null>();
  for (const sub of subscriptions) {
    const ownerKey = `${sub.org_id}:${sub.user_id}:${sub.client_id}:${(sub.workspace_ids ?? []).join(",")}`;
    if (!owners.has(ownerKey)) owners.set(ownerKey, await liveOwner(sql, sub));
    const owner = owners.get(ownerKey);
    if (!owner) {
      await dropUnreachable(sql, sub);
      continue;
    }
    let occurrences: EventOccurrence[] = [];
    try {
      occurrences = sub.event_name === "alert.triggered" ? await alertOccurrences(sql, sub, owner, env)
        : sub.event_name === "launch.status_changed" ? await launchOccurrences(sql, sub, owner)
        : sub.event_name === "ad_rotation.ready" ? await rotationOccurrences(sql, sub, owner)
        : await exportOccurrences(sql, sub, owner);
    } catch (error) {
      console.error("[events] produce failed", sub.id, error instanceof Error ? error.message : String(error));
      continue;
    }
    let latest = ms(sub.watermark);
    for (const event of occurrences) {
      const body = eventBody(event);
      if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES) continue;
      const inserted = await sql`INSERT INTO mcp_event_deliveries (subscription_id, event_id, body, occurred_at)
        VALUES (${sub.id}, ${event.eventId}, ${body}, ${event.timestamp}::timestamptz) ON CONFLICT DO NOTHING RETURNING event_id` as Row[];
      produced += inserted.length;
      latest = Math.max(latest, Date.parse(event.timestamp));
    }
    if (latest > ms(sub.watermark)) {
      await sql`UPDATE mcp_event_subscriptions SET watermark = ${new Date(latest).toISOString()}::timestamptz WHERE id = ${sub.id}`;
    }
  }
  const delivery = await deliverDue(sql, env, deps);
  return { produced, ...delivery };
}

type Due = Subscription & { event_id: string; body: string; attempts: number; delivery_created_at: string };

export async function deliverDue(sql: Sql, env: Env, deps: SweepDeps = {}) {
  const post = deps.post ?? defaultPoster;
  const resolve = deps.resolve ?? dohResolver;
  const due = await sql`
    UPDATE mcp_event_deliveries d SET attempts = d.attempts + 1, next_attempt_at = now() + interval '5 minutes'
    FROM (
      SELECT d2.subscription_id, d2.event_id FROM mcp_event_deliveries d2
      JOIN mcp_event_subscriptions s2 ON s2.id = d2.subscription_id
      WHERE d2.state = 'pending' AND d2.next_attempt_at <= now() AND s2.deleted_at IS NULL
      ORDER BY d2.next_attempt_at ASC LIMIT 25 FOR UPDATE OF d2 SKIP LOCKED
    ) picked, mcp_event_subscriptions s
    WHERE d.subscription_id = picked.subscription_id AND d.event_id = picked.event_id AND s.id = d.subscription_id
    RETURNING s.*, d.event_id, d.body, d.attempts, d.created_at AS delivery_created_at` as unknown as Due[];
  let delivered = 0;
  let failed = 0;
  const owners = new Map<string, boolean>();
  for (const item of due) {
    const ownerKey = `${item.org_id}:${item.user_id}:${item.client_id}:${(item.workspace_ids ?? []).join(",")}`;
    if (!owners.has(ownerKey)) owners.set(ownerKey, Boolean(await liveOwner(sql, item)));
    if (!owners.get(ownerKey)) {
      await dropUnreachable(sql, item);
      continue;
    }
    const keys: Uint8Array[] = [];
    try {
      const current = secretBytes(await decryptToken(item.secret_ciphertext, env.TOKEN_ENCRYPTION_KEY!));
      if (current) keys.push(current);
      if (item.previous_secret_ciphertext && item.previous_secret_until && ms(item.previous_secret_until) > Date.now()) {
        const previous = secretBytes(await decryptToken(item.previous_secret_ciphertext, env.TOKEN_ENCRYPTION_KEY!));
        if (previous) keys.push(previous);
      }
    } catch { /* No usable key: abandoned below. */ }
    if (!keys.length) {
      await sql`UPDATE mcp_event_deliveries SET state = 'abandoned', last_error = 'secret_unavailable' WHERE subscription_id = ${item.id} AND event_id = ${item.event_id}`;
      failed++;
      continue;
    }
    let status = 0;
    let reason: FailureReason | null = null;
    try {
      const url = checkCallbackUrl(item.callback_url);
      await assertPublicDestination(url, resolve);
      const response = await signedPost(post, { url, id: item.event_id, body: item.body, keys, subscriptionId: item.id });
      status = response.status;
      if (status >= 200 && status < 300) reason = null;
      else reason = status >= 500 ? "http_5xx" : "http_4xx";
    } catch (error) {
      reason = error instanceof EventError ? "connection_refused" : reasonOf(error);
    }
    if (!reason) {
      delivered++;
      await sql`UPDATE mcp_event_deliveries SET state = 'delivered', delivered_at = now(), last_status = ${status}, last_error = NULL WHERE subscription_id = ${item.id} AND event_id = ${item.event_id}`;
      await sql`UPDATE mcp_event_subscriptions SET last_delivery_at = now(), last_error = NULL, failed_since = NULL WHERE id = ${item.id}`;
      continue;
    }
    failed++;
    const expired = item.attempts >= MAX_ATTEMPTS || Date.now() - ms(item.delivery_created_at) > RETRY_WINDOW_MS || status === 410 || status === 413;
    await sql`UPDATE mcp_event_deliveries SET
        state = ${expired ? "abandoned" : "pending"},
        next_attempt_at = now() + ${`${backoffMs(item.attempts)} milliseconds`}::interval,
        last_status = ${status || null}, last_error = ${reason}
      WHERE subscription_id = ${item.id} AND event_id = ${item.event_id}`;
    await sql`UPDATE mcp_event_subscriptions SET last_error = ${reason}, failed_since = COALESCE(failed_since, now()) WHERE id = ${item.id}`;
  }
  return { delivered, failed };
}

export async function listSubscriptions(sql: Sql | null, account: BoundAccount) {
  if (!sql || account.dev || !await ensureChatgptSchema(sql)) return [];
  const rows = await sql`
    SELECT id, event_name, arguments, created_at, refresh_before, active, last_delivery_at, last_error
    FROM mcp_event_subscriptions
    WHERE org_id = ${account.orgId} AND user_id = ${account.userId ?? account.clerkUserId} AND deleted_at IS NULL
    ORDER BY created_at DESC LIMIT 50` as Row[];
  const iso = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);
  return rows.map((row) => ({
    id: String(row.id),
    event: String(row.event_name),
    arguments: record(row.arguments) ?? {},
    createdAt: iso(row.created_at),
    refreshBefore: iso(row.refresh_before),
    active: row.active === true,
    lastDeliveryAt: iso(row.last_delivery_at),
    lastError: typeof row.last_error === "string" ? row.last_error : null,
  }));
}

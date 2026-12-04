import { z } from "zod";
import { descriptionOf } from "./json-schema";
import type { ToolShape } from "./registry";
import { reportGoogleRefreshFailure, type GoogleRefreshFailureHook } from "@get-mcp-ads/db/google-oauth";
import { contactMember, e164, normalizeEmail, sha256Hex, type ContactMember } from "./audience-hash";

type Row = Record<string, any>;
type Collector = {
  tool: (
    name: string,
    description: string,
    shape: ToolShape,
    handler: (args: Row) => Promise<unknown>,
  ) => void;
};
export const GOOGLE_EXTENDED_WRITES = new Set([
  "google_ads_apply_plan",
  "google_ads_upload_video",
  "google_ads_remove_video_upload",
  "google_ads_create_conversion_action",
  "google_ads_create_user_list",
  "google_ads_upload_customer_match",
  "google_ads_create_custom_audience",
  "google_ads_dismiss_recommendations",
  "google_ads_create_seasonality_adjustment",
  "google_ads_create_data_exclusion",
  "google_ads_remove_bidding_adjustments",
  "google_ads_set_budget_network_priorities",
  "google_ads_update_bidding_target",
]);
const BASE = "https://googleads.googleapis.com/v26";
const resources = {
  conversionActionOperation: "conversionActions",
  campaignBudgetOperation: "campaignBudgets",
  biddingStrategyOperation: "biddingStrategies",
  campaignOperation: "campaigns",
  adGroupOperation: "adGroups",
  adGroupAdOperation: "adGroupAds",
  adOperation: "ads",
  assetOperation: "assets",
  assetGroupOperation: "assetGroups",
  assetGroupAssetOperation: "assetGroupAssets",
  assetGroupSignalOperation: "assetGroupSignals",
  audienceOperation: "audiences",
  campaignAssetOperation: "campaignAssets",
  adGroupAssetOperation: "adGroupAssets",
  campaignCriterionOperation: "campaignCriteria",
  adGroupCriterionOperation: "adGroupCriteria",
  sharedSetOperation: "sharedSets",
  sharedCriterionOperation: "sharedCriteria",
  campaignSharedSetOperation: "campaignSharedSets",
  assetGroupListingGroupFilterOperation: "assetGroupListingGroupFilters",
  customConversionGoalOperation: "customConversionGoals",
  conversionGoalCampaignConfigOperation: "conversionGoalCampaignConfigs",
  campaignConversionGoalOperation: "campaignConversionGoals",
} as const;
const updateOnly = new Set<string>(["conversionGoalCampaignConfigOperation", "campaignConversionGoalOperation"]);
const json = z.record(z.string(), z.unknown());
const operation = z
  .object({
    kind: z.enum(
      Object.keys(resources) as [
        keyof typeof resources,
        ...(keyof typeof resources)[],
      ],
    ),
    create: json.optional(),
    update: json.optional(),
    remove: z.string().optional(),
    updateMask: z.string().min(1).optional(),
  })
  .strict();
const result = (v: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }],
});

function canonical(v: any): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}
async function digest(v: unknown) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(canonical(v)),
      ),
    ),
  )
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
}
function previewData(v: any): any {
  if (Array.isArray(v)) return v.map(previewData);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [
        k,
        k === "data" && typeof x === "string"
          ? `[base64 media: ${x.length} characters]`
          : previewData(x),
      ]),
    );
  return v;
}
function criterionInfo(body: Row) {
  const info = (field: "location" | "language", key: string, collection: string) => {
    const v = body[field];
    if (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v))) body[field] = { [key]: `${collection}/${v}` };
    else if (typeof v === "string" && v.startsWith(`${collection}/`)) body[field] = { [key]: v };
  };
  info("location", "geoTargetConstant", "geoTargetConstants");
  info("language", "languageConstant", "languageConstants");
}

export function normalizeGooglePlan(customerId: string, input: unknown[]) {
  if (!/^\d{10}$/.test(customerId))
    throw new Error("Use a ten-digit customer ID.");
  const prefix = `customers/${customerId}/`;
  function check(v: any) {
    if (
      typeof v === "string" &&
      v.startsWith("customers/") &&
      !v.startsWith(prefix)
    )
      throw new Error(
        "Every customer resource must belong to the selected customerId.",
      );
    if (Array.isArray(v)) v.forEach(check);
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) {
        if (
          /access.?token|refresh.?token|developer.?token|authorization|client.?secret/i.test(
            k,
          )
        )
          throw new Error("Do not put credentials in a plan.");
        if (
          k === "data" &&
          typeof x === "string"
        ) {
          let valid = x.length > 0 && x.length <= 6_990_508 && /^[A-Za-z0-9+/]*={0,2}$/.test(x);
          try { valid = valid && atob(x).length <= 5 * 1024 * 1024; }
          catch { valid = false; }
          if (!valid) throw new Error("Image data must be base64, at most 5 MiB decoded.");
        }
        check(x);
      }
  }
  return input.map((raw) => {
    const op = operation.parse(raw);
    if (
      [op.create, op.update, op.remove].filter((x) => x !== undefined)
        .length !== 1
    )
      throw new Error(
        "Each operation needs exactly one of create, update or remove.",
      );
    if (op.update && !op.updateMask)
      throw new Error("Updates require an explicit updateMask.");
    if (updateOnly.has(op.kind) && !op.update)
      throw new Error(`${op.kind} only updates the goals Google creates with each campaign.`);
    if (op.kind === "adOperation" && op.update &&
        ("name" in op.update || op.updateMask?.split(",").some((field) => field.trim() === "name")))
      throw new Error("Google ad.name is immutable. Edit supported creative fields, or explicitly create a new paused ad with the desired name; never silently replace the original.");
    if (!op.update && op.updateMask)
      throw new Error("updateMask is only valid on updates.");
    if (
      op.updateMask &&
      /(^|,)\s*(\*|resource_name)\s*(,|$)/.test(op.updateMask)
    )
      throw new Error(
        "Use a precise updateMask; never wildcard or resource_name.",
      );
    const body: any = structuredClone(op.create ?? op.update);
    const expected = prefix + resources[op.kind] + "/";
    const resource = op.remove ?? body?.resourceName;
    if ((op.update || op.remove) && !resource)
      throw new Error("Update/remove requires a resource name.");
    if (
      resource &&
      (!resource.startsWith(expected) ||
        !/^-?\d+(~[A-Za-z0-9_-]+)*$/.test(resource.slice(expected.length)))
    )
      throw new Error(`Expected resource in ${expected}.`);
    if (
      op.create &&
      [
        "campaignOperation",
        "adGroupOperation",
        "adGroupAdOperation",
        "assetGroupOperation",
      ].includes(op.kind)
    ) {
      if (body.status && body.status !== "PAUSED")
        throw new Error("New campaigns, groups and ads must be PAUSED.");
      body.status = "PAUSED";
    }
    if (op.create && op.kind === "campaignOperation") {
      if (body.advertisingChannelType === "VIDEO")
        throw new Error(
          "Google Ads API cannot create VIDEO campaigns. Use an explicitly requested DEMAND_GEN video campaign instead.",
        );
      if (
        ![
          "CONTAINS_EU_POLITICAL_ADVERTISING",
          "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
        ].includes(body.containsEuPoliticalAdvertising)
      )
        throw new Error(
          "Explicit EU political advertising declaration required.",
        );
    }
    if (op.create && (op.kind === "campaignCriterionOperation" || op.kind === "adGroupCriterionOperation")) criterionInfo(body);
    const value = op.remove
      ? { remove: op.remove }
      : op.create
        ? { create: body }
        : { update: body, updateMask: op.updateMask };
    check(value);
    return { [op.kind]: value };
  });
}

export function registerGoogleExtendedWrites(
  c: Collector,
  config: Record<string, string>,
) {
  const original = c;
  const descriptions: Record<string, string> = {
    customerId: "Selected Google Ads customer ID, not the manager account.",
    currency:
      "Actual account currency as a three-letter ISO code; verified natively before writes.",
    loginCustomerId:
      "Optional MCC ID; defaults to the selected account's inferred manager.",
    testAccountOnly:
      "Only for accounts Google flags test_account (under a test manager). An ordinary account used for tests is not one.",
    confirm:
      "Apply only when true and expectedPlanHash matches the exact preview.",
    validateOnly:
      "Ask Google to validate without applying. Takes priority over confirm.",
    expectedPlanHash:
      "SHA-256 planHash from the preview of this exact payload, required for application.",
    uploadId:
      "Numeric ID of a video uploaded through Google Ads in this customer.",
    title: "Nonempty title for this new video upload.",
    mimeType: "Actual MIME type of the supplied video bytes.",
  };
  c = {
    tool: (n, d, shape, h) =>
      original.tool(
        n,
        d,
        Object.fromEntries(
          Object.entries(shape).map(([k, v]) => [
            k,
            descriptionOf(v) ? v : v.describe(descriptions[k] ?? k),
          ]),
        ),
        h,
      ),
  };
  registerGoogleVideoWrites(c, config);
  registerGoogleConversionWrites(c, config);
  registerGoogleAudienceWrites(c, config);
  registerGoogleRecommendationWrites(c, config);
  registerGoogleBiddingEventWrites(c, config);
  registerGoogleBudgetNetworkWrites(c, config);
  registerGoogleBiddingTargetWrites(c, config);
  c.tool(
    "google_ads_apply_plan",
    "Preview, validate and atomically apply a Google Ads build/change plan: campaigns, budgets, ad groups, RSA/Display/Demand Gen ads, image/text/YouTube assets, PMax asset groups and links, keywords, geographic/language targeting listing groups and conversion action configuration (no conversion event uploads). Native REST camelCase fields; amounts are integer micros of the explicitly stated currency. Supports temporary negative resource IDs for ordered creation in one transaction. No VIDEO campaign creation (Google API restriction), billing, account access changes, customer lists or conversion uploads. New campaigns/groups/ads are always PAUSED. Call first without confirm to inspect the plan and get planHash; validateOnly asks Google without applying; execution requires confirm and the matching expectedPlanHash. Read back results with google_ads_run_gaql. Never retry a creation after an uncertain network result before checking its name/IDs.",
    {
      customerId: z.string().regex(/^[\d-]+$/),
      currency: z
        .string()
        .regex(/^[A-Z]{3}$/)
        .describe(
          "Actual account currency, mandatory even when only linking assets.",
        ),
      operations: z
        .array(operation)
        .min(1)
        .max(100)
        .describe(
          "Ordered operations. kind is a native MutateOperation field; create/update contains native REST fields; remove is the full owned resource name. Images use imageAsset.data base64 bytes; videos use youtubeVideoAsset.youtubeVideoId (already uploaded on YouTube).",
        ),
      loginCustomerId: z
        .string()
        .regex(/^[\d-]+$/)
        .optional(),
      testAccountOnly: z
        .boolean()
        .optional()
        .describe(
          "Only for accounts Google flags test_account (under a test manager); true refuses an ordinary account used for tests.",
        ),
      validateOnly: z.boolean().optional(),
      confirm: z.boolean().optional(),
      expectedPlanHash: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    },
    async (a) => {
      const cid = a.customerId.replace(/-/g, "");
      const operations = normalizeGooglePlan(cid, a.operations);
      if (JSON.stringify(operations).length > 12_000_000)
        throw new Error(
          "Plan too large; upload assets in separate confirmed plans and reference their resource names.",
        );
      const manager = (a.loginCustomerId ?? config.loginCustomerId)?.replace(
        /-/g,
        "",
      );
      const planHash = await digest({
        customerId: cid,
        currency: a.currency,
        manager: manager ?? null,
        testAccountOnly: a.testAccountOnly === true,
        operations,
      });
      if (!a.confirm && !a.validateOnly)
        return result({
          applied: false,
          planHash,
          customerId: cid,
          currency: a.currency,
          operationCount: operations.length,
          operations: previewData(operations),
        });
      if (a.confirm && !a.validateOnly && a.expectedPlanHash !== planHash)
        throw new Error(
          "Preview this exact plan first and provide its matching expectedPlanHash.",
        );
      let sent = false;
      let session: Awaited<ReturnType<typeof googleSession>> | undefined;
      let response: unknown;
      try {
        session = await googleSession(
          config,
          cid,
          a.currency,
          a.testAccountOnly,
          manager,
        );
        sent = true;
        response = await session.api("googleAds:mutate", {
          mutateOperations: operations,
          partialFailure: false,
          validateOnly: a.validateOnly === true,
        });
      } catch (e) {
        const limited = !a.validateOnly && e instanceof GoogleAdsHttpError ? googleRateLimited(e.status, e.errors, { planHash, customerId: cid }) : undefined;
        if (limited) return limited;
        const refused =
          !sent || (e instanceof GoogleAdsHttpError && e.status >= 400 && e.status < 500);
        if (!refused && !a.validateOnly && session) {
          const settled = await settleByReadback(session, operations, e, { planHash, customerId: cid, currency: a.currency, operationCount: operations.length, testAccount: session.customer.testAccount === true });
          if (settled) return settled;
        }
        if (!refused || a.validateOnly) throw e;
        return {
          isError: true,
          ...result({
            applied: false,
            outcome: "rejected",
            error: (e as Error).message,
            ...(e instanceof GoogleAdsHttpError
              ? { httpStatus: e.status, errors: e.errors }
              : {}),
            retrySafe: false,
            planHash,
            customerId: cid,
          }),
        };
      }
      const { customer } = session!;
      return result({
        applied: a.validateOnly !== true,
        validatedByGoogle: true,
        planHash,
        operationCount: operations.length,
        customerId: cid,
        currency: a.currency,
        testAccount: customer.testAccount === true,
        result: response,
      });
    },
  );
}

const PACIFIC = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
export function nextPacificMidnight(now = Date.now()): number {
  const at = (t: number) => {
    const p: Record<string, number> = Object.fromEntries(PACIFIC.formatToParts(t).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
    return { year: p.year, month: p.month, day: p.day, offset: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000 };
  };
  const today = at(now), midnight = Date.UTC(today.year, today.month - 1, today.day + 1);
  return midnight - at(midnight - today.offset).offset;
}
export function googleRateLimited(status: number, errors: unknown[], extra: Row = {}, now = Date.now()) {
  const quota = errors.map((e) => ((e as Row)?.code ?? (e as Row)?.errorCode)?.quotaError).filter((q) => typeof q === "string");
  const daily = quota.includes("RESOURCE_EXHAUSTED");
  if (status < 400 || status >= 500 || (status !== 429 && !daily && !quota.includes("RESOURCE_TEMPORARILY_EXHAUSTED"))) return undefined;
  const delays = errors.map((e) => String((e as Row)?.details?.quotaErrorDetails?.retryDelay ?? "").match(/^(\d+(?:\.\d+)?)s$/)?.[1]).filter(Boolean).map(Number);
  const retryAt = new Date(daily ? nextPacificMidnight(now) + 300_000 : now + Math.min(3600, Math.max(60, ...delays)) * 1000).toISOString();
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: JSON.stringify({ applied: false, outcome: "rate_limited", retryAt, quota: daily ? "daily_operations" : "short_term", httpStatus: status, errors, ...extra,
      error: daily
        ? `Google refused this request: its daily operations quota is used up (QuotaError RESOURCE_EXHAUSTED). Nothing was created or changed. Google resets it at midnight Pacific time: send the same request again after ${retryAt}.`
        : `Google refused this request for its short-term rate limit (HTTP ${status}); nothing was created or changed. Send the same request again after ${retryAt}.` }, null, 2) }],
    _meta: { providerNotApplied: "rate_limited", providerRetryAt: retryAt },
  };
}

const READBACK: Partial<Record<keyof typeof resources, { table: string; json: string; fields: Record<string, string> }>> = {
  campaignOperation: { table: "campaign", json: "campaign", fields: { status: "status", name: "name", start_date_time: "startDateTime", end_date_time: "endDateTime" } },
  adGroupOperation: { table: "ad_group", json: "adGroup", fields: { status: "status", name: "name" } },
  adGroupAdOperation: { table: "ad_group_ad", json: "adGroupAd", fields: { status: "status" } },
  campaignBudgetOperation: { table: "campaign_budget", json: "campaignBudget", fields: { amount_micros: "amountMicros" } },
};
const RESULT_KEY: Record<string, string> = { campaignOperation: "campaignResult", adGroupOperation: "adGroupResult", adGroupAdOperation: "adGroupAdResult", campaignBudgetOperation: "campaignBudgetResult" };
const snake = (path: string) => path.trim().replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
const comparable = (field: string, v: unknown) => /date_time$/.test(field) ? String(v ?? "").replace(/\D/g, "").padEnd(14, "0") : String(v ?? "");

export function readbackTargets(operations: Row[]) {
  const targets: { kind: string; resourceName: string; json: string; table: string; expected: Record<string, { path: string; value: unknown }> }[] = [];
  for (const wrapped of operations) {
    const [kind, op] = Object.entries(wrapped)[0] as [keyof typeof resources, Row];
    const spec = READBACK[kind];
    if (!spec || !op?.update || typeof op.updateMask !== "string") return undefined;
    const expected: Record<string, { path: string; value: unknown }> = {};
    for (const raw of op.updateMask.split(",")) {
      const field = snake(raw), json = spec.fields[field];
      if (!json || op.update[json] === undefined || op.update[json] === null) return undefined;
      expected[field] = { path: json, value: op.update[json] };
    }
    if (!Object.keys(expected).length || typeof op.update.resourceName !== "string" || /\/-\d/.test(op.update.resourceName)) return undefined;
    targets.push({ kind, resourceName: op.update.resourceName, json: spec.json, table: spec.table, expected });
  }
  return targets.length ? targets : undefined;
}

async function settleByReadback(session: { api: (path: string, body: unknown) => Promise<any> }, operations: Row[], error: unknown, receipt: Row) {
  const targets = readbackTargets(operations);
  if (!targets) return undefined;
  const rows = new Map<string, Row>();
  try {
    for (const table of new Set(targets.map((t) => t.table))) {
      const own = targets.filter((t) => t.table === table), spec = Object.values(READBACK).find((r) => r!.table === table)!;
      const fields = [...new Set(own.flatMap((t) => Object.keys(t.expected)))].map((f) => `${table}.${f}`);
      const query = `SELECT ${table}.resource_name, ${fields.join(", ")} FROM ${table} WHERE ${table}.resource_name IN (${own.map((t) => `'${t.resourceName.replace(/'/g, "")}'`).join(", ")})`;
      const read = await session.api("googleAds:search", { query });
      for (const row of (read?.results ?? []) as Row[]) { const entity = row?.[spec.json] as Row | undefined; if (typeof entity?.resourceName === "string") rows.set(entity.resourceName, entity); }
    }
  } catch { return undefined; }
  let present = 0, absent = 0;
  const entities: Row[] = [];
  for (const t of targets) {
    const entity = rows.get(t.resourceName);
    if (!entity) return undefined;
    const read: Row = { resourceName: t.resourceName };
    for (const [field, { path, value }] of Object.entries(t.expected)) {
      read[path] = entity[path] ?? null;
      if (comparable(field, entity[path]) === comparable(field, value)) present++; else absent++;
    }
    entities.push(read);
  }
  const platformError = { error: (error as Error)?.message?.slice(0, 600) ?? String(error), ...(error instanceof GoogleAdsHttpError ? { httpStatus: error.status, errors: error.errors } : {}) };
  if (present && !absent) return result({
    applied: true, ...receipt, platformError,
    result: { mutateOperationResponses: targets.map((t) => ({ [RESULT_KEY[t.kind]]: { resourceName: t.resourceName } })) },
    verification: { confirmed: true, mode: "readback_after_error", entities },
    message: "Google answered with an error, but a read shows every requested value in place: the change applied. Do not send it again.",
  });
  if (absent && !present) return {
    isError: true,
    ...result({
      applied: false, outcome: "not_applied", retrySafe: true, ...receipt, ...platformError,
      verification: { confirmed: true, mode: "readback_after_error", notApplied: true, entities },
      nextAction: "Google answered with an error and a read shows the previous values still in place: nothing changed. The person may send the same change again; it is never retried automatically.",
    }),
  };
  return undefined;
}

class GoogleAdsHttpError extends Error {
  constructor(
    readonly status: number,
    readonly errors: unknown[],
    message: string,
  ) {
    super(message);
  }
}

async function googleSession(
  config: Record<string, string>,
  cid: string,
  currency: string,
  testAccountOnly: boolean,
  manager?: string,
) {
  const auth = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
    }),
  });
  const token: any = await auth.json();
  if (!auth.ok) await reportGoogleRefreshFailure((config as unknown as { onRefreshFailure?: GoogleRefreshFailureHook }).onRefreshFailure, token);
  if (!auth.ok || !token.access_token)
    throw new Error(
      "Google authorization could not be refreshed. Reconnect the Google Ads source.",
    );
  const headers: Record<string, string> = {
    authorization: `Bearer ${token.access_token}`,
    "developer-token": config.developerToken,
    "content-type": "application/json",
  };
  if (manager) headers["login-customer-id"] = manager;
  async function api(path: string, body: unknown) {
    const r = await fetch(`${BASE}/customers/${cid}/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const x: any = await r.json();
    if (!r.ok) {
      const errors = x.error?.details
        ?.flatMap((d: any) => d.errors ?? [])
        .map((e: any) => ({
          code: e.errorCode,
          message: e.message,
          location: e.location,
          ...(e.details ? { details: e.details } : {}),
        }));
      throw new GoogleAdsHttpError(
        r.status,
        errors ?? [],
        `Google Ads: ${JSON.stringify(errors?.length ? errors : (x.error?.message ?? r.status)).slice(0, 4000)}`,
      );
    }
    return x;
  }
  const read = await api("googleAds:search", {
    query:
      "SELECT customer.id, customer.currency_code, customer.test_account FROM customer",
  });
  const customer = read.results?.[0]?.customer;
  if (customer?.id !== cid || customer?.currencyCode !== currency)
    throw new Error("Customer identity or currency does not match the plan.");
  if (testAccountOnly && customer.testAccount !== true)
    throw new Error("This plan requires a Google test account.");
  const scopes = typeof token.scope === "string" ? token.scope.split(" ").filter(Boolean) : null;
  return { headers, api, customer, scopes, accessToken: String(token.access_token) };
}

export function registerGoogleVideoReads(c: Collector, config: Record<string, string>) {
  c.tool("google_ads_get_video_upload", "Read the processing state and YouTube video ID of one Google Ads upload in the selected customer. Use only the returned videoId after state=PROCESSED. This is a read; it does not upload again.", {
    customerId: z.string().regex(/^[\d-]+$/), currency: z.string().regex(/^[A-Z]{3}$/).describe("Actual customer currency, verified before reading the upload."),
    uploadId: z.string().regex(/^\d+$/).describe("Numeric upload ID returned by google_ads_upload_video."),
    loginCustomerId: z.string().regex(/^[\d-]+$/).optional().describe("Optional MCC manager ID; defaults to the configured manager."), testAccountOnly: z.boolean().optional().describe("Require customer.test_account=true; enable for sandbox checks."),
  }, async raw => {
    const a = z.object({ customerId: z.string().regex(/^[\d-]+$/), currency: z.string().regex(/^[A-Z]{3}$/), uploadId: z.string().regex(/^\d+$/), loginCustomerId: z.string().regex(/^[\d-]+$/).optional(), testAccountOnly: z.boolean().optional() }).strict().parse(raw);
    const cid = a.customerId.replace(/-/g, "");
    const { api } = await googleSession(config, cid, a.currency, a.testAccountOnly === true, (a.loginCustomerId ?? config.loginCustomerId)?.replace(/-/g, ""));
    const resourceName = `customers/${cid}/youTubeVideoUploads/${a.uploadId}`;
    const response = await api("googleAds:search", { query: `SELECT you_tube_video_upload.resource_name, you_tube_video_upload.state, you_tube_video_upload.video_id FROM you_tube_video_upload WHERE you_tube_video_upload.resource_name = '${resourceName}' LIMIT 1` });
    const video = response.results?.[0]?.youTubeVideoUpload;
    return result({ uploadId: a.uploadId, state: video?.state ?? "NOT_FOUND", ...(video?.state === "PROCESSED" && video.videoId ? { videoId: video.videoId } : {}) });
  });
}

export function registerGoogleCustomerMatchReads(c: Collector, config: Record<string, string>) {
  const shape = {
    customerId: z.string().regex(/^[\d-]+$/).describe("Selected Google Ads customer ID, not the manager account."),
    currency: z.string().regex(/^[A-Z]{3}$/).describe("Actual customer currency, verified before reading."),
    userListId: numericId.describe("Numeric ID of the Customer Match list."),
    requestId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional().describe("requestId returned by google_ads_upload_customer_match, to read its processing status."),
    loginCustomerId: z.string().regex(/^[\d-]+$/).optional().describe("Optional MCC manager ID; defaults to the configured manager."),
    testAccountOnly: z.boolean().optional().describe("Require customer.test_account=true; enable for sandbox checks."),
  };
  c.tool("google_ads_get_customer_match_status", "Read a Customer Match list of the selected customer through Google's Data Manager API: estimated members on Search, Display, YouTube and Gmail, and match rate. With requestId, also the processing status of one google_ads_upload_customer_match request: PROCESSING, SUCCESS, PARTIAL_SUCCESS or FAILED, records, identifiers, match rate range, errors and warnings. Google takes 30 minutes to 24 hours. Read-only.", shape, async (raw) => {
    const a = z.object(shape).strict().parse(raw);
    const cid = a.customerId.replace(/-/g, "");
    if (!/^\d{10}$/.test(cid)) throw new Error("Use a ten-digit customer ID.");
    const login = (a.loginCustomerId ?? config.loginCustomerId)?.replace(/-/g, "");
    const { scopes, accessToken } = await googleSession(config, cid, a.currency, a.testAccountOnly === true, login);
    if (scopes && !scopes.includes(DATA_MANAGER_SCOPE)) throw new Error(DATA_MANAGER_RECONNECTION);
    const read = async (path: string, loginAccount?: string) => {
      try { return await dataManager(accessToken, path, undefined, loginAccount); }
      catch (e) { if (e instanceof DataManagerHttpError && scopeMissing(e)) throw new Error(DATA_MANAGER_RECONNECTION); throw e; }
    };
    const list = await read(`accountTypes/GOOGLE_ADS/accounts/${cid}/userLists/${a.userListId}`, login && login !== cid ? login : undefined);
    const count = (v: unknown) => (v === undefined || v === null || v === "" ? null : Number(v));
    const size = list.sizeInfo ?? {};
    const answer: Row = {
      customerId: cid,
      userListId: a.userListId,
      list: {
        name: list.displayName,
        membershipStatus: list.membershipStatus,
        members: { search: count(size.searchNetworkMembersCount), display: count(size.displayNetworkMembersCount), youtube: count(size.youtubeMembersCount), gmail: count(size.gmailMembersCount) },
        matchRatePercentage: list.ingestedUserListInfo?.contactIdInfo?.matchRatePercentage ?? null,
      },
      note: "Sizes are Google's estimates. A list serves only once it has enough active members.",
    };
    if (a.requestId) {
      const status = await read(`requestStatus:retrieve?requestId=${encodeURIComponent(a.requestId)}`);
      const d: Row | undefined = (status.requestStatusPerDestination ?? []).find((s: Row) =>
        String(s.destination?.operatingAccount?.accountId ?? "") === cid &&
        (s.destination?.productDestinationId === undefined || String(s.destination.productDestinationId) === a.userListId));
      if (!d) answer.request = { requestId: a.requestId, status: "NOT_FOR_THIS_LIST", message: "This request did not send members to this list of this customer." };
      else {
        const detail: Row = Object.values(d.audienceMembersIngestionStatus ?? d.audienceMembersRemovalStatus ?? {})[0] ?? {};
        answer.request = {
          requestId: a.requestId,
          operation: d.audienceMembersRemovalStatus ? "remove" : "add",
          status: d.requestStatus,
          records: count(detail.recordCount),
          ...(Array.isArray(detail.dataTypeCounts) ? { identifiers: Object.fromEntries(detail.dataTypeCounts.map((t: Row) => [t.type, count(t.count)])) } : detail.userIdentifierCount !== undefined ? { identifiers: count(detail.userIdentifierCount) } : {}),
          ...(detail.uploadMatchRateRange ? { uploadMatchRateRange: detail.uploadMatchRateRange } : {}),
          ...(d.errorInfo?.errorCounts?.length ? { errors: d.errorInfo.errorCounts.map((e: Row) => ({ reason: e.reason, records: count(e.recordCount) })) } : {}),
          ...(d.warningInfo?.warningCounts?.length ? { warnings: d.warningInfo.warningCounts.map((w: Row) => ({ reason: w.reason, records: count(w.recordCount) })) } : {}),
        };
      }
    }
    return result(answer);
  });
}

function registerGoogleVideoWrites(
  c: Collector,
  config: Record<string, string>,
) {
  const common = {
    customerId: z.string().regex(/^[\d-]+$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    loginCustomerId: z
      .string()
      .regex(/^[\d-]+$/)
      .optional(),
    testAccountOnly: z.boolean().optional(),
    confirm: z.boolean().optional(),
    expectedPlanHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  };
  c.tool(
    "google_ads_upload_video",
    "Upload MP4/WebM/QuickTime bytes (max 16 MiB) to the Google-managed YouTube channel for the selected ad account. Visibility is UNLISTED: viewable by anyone with the link, not private. Default preview omits bytes and returns planHash; confirm requires expectedPlanHash. This API has no validateOnly. After upload, query you_tube_video_upload.state and video_id with google_ads_run_gaql; only use the video ID after PROCESSED, via google_ads_apply_plan assetOperation.youtubeVideoAsset. No automatic retry after an uncertain upload.",
    {
      ...common,
      bytesBase64: z
        .string()
        .min(4)
        .max(22_369_624)
        .describe(
          "Raw base64 video bytes, no data URL. Prefer an existing YouTube asset for large videos.",
        ),
      mimeType: z.enum(["video/mp4", "video/webm", "video/quicktime"]),
      title: z.string().trim().min(1).max(100),
      description: z
        .string()
        .trim()
        .min(1)
        .max(5000)
        .describe(
          "Nonempty video description; Google rejects an empty value during upload.",
        ),
      visibility: z
        .literal("UNLISTED")
        .describe(
          "Explicit acknowledgment of the visibility of this YouTube upload.",
        ),
    },
    async (a) => {
      const cid = a.customerId.replace(/-/g, "");
      if (!/^\d{10}$/.test(cid))
        throw new Error("Use a ten-digit customer ID.");
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(a.bytesBase64))
        throw new Error("Invalid base64 video.");
      let binary: string;
      try {
        binary = atob(a.bytesBase64);
      } catch {
        throw new Error("Invalid base64 video.");
      }
      if (binary.length > 16 * 1024 * 1024)
        throw new Error("Video exceeds 16 MiB.");
      const manager = (a.loginCustomerId ?? config.loginCustomerId)?.replace(
        /-/g,
        "",
      );
      const planHash = await digest({
        customerId: cid,
        currency: a.currency,
        manager: manager ?? null,
        testAccountOnly: a.testAccountOnly === true,
        title: a.title,
        description: a.description ?? "",
        mimeType: a.mimeType,
        visibility: a.visibility,
        bytes: a.bytesBase64,
      });
      if (!a.confirm)
        return result({
          applied: false,
          planHash,
          customerId: cid,
          title: a.title,
          description: a.description,
          mimeType: a.mimeType,
          visibility: a.visibility,
          byteLength: binary.length,
        });
      if (a.expectedPlanHash !== planHash)
        throw new Error(
          "Preview this exact upload first and supply expectedPlanHash.",
        );
      let session: Awaited<ReturnType<typeof googleSession>>;
      try {
        session = await googleSession(config, cid, a.currency, a.testAccountOnly, manager);
      } catch (e) {
        const limited = e instanceof GoogleAdsHttpError ? googleRateLimited(e.status, e.errors, { planHash, customerId: cid }) : undefined;
        if (limited) return limited;
        throw e;
      }
      const { headers } = session;
      const start = await fetch(
        `https://googleads.googleapis.com/resumable/upload/v26/customers/${cid}/youTubeVideoUploads:create`,
        {
          method: "POST",
          redirect: "manual",
          headers: {
            ...headers,
            "X-Goog-Upload-Protocol": "resumable",
            "X-Goog-Upload-Command": "start",
            "X-Goog-Upload-Header-Content-Length": String(binary.length),
          },
          body: JSON.stringify({
            customer_id: cid,
            you_tube_video_upload: {
              video_title: a.title,
              video_description: a.description ?? "",
              video_privacy: "UNLISTED",
            },
          }),
        },
      );
      if (!start.ok) {
        const body = (await start.json().catch(() => ({}))) as Row;
        const details = Array.isArray((body?.error as Row)?.details) ? ((body.error as Row).details as Row[]) : [];
        const limited = googleRateLimited(start.status, details.flatMap((d) => (Array.isArray(d?.errors) ? d.errors : [])), { planHash, customerId: cid });
        if (limited) return limited;
      }
      if (!start.ok)
        throw new Error(
          `Google video upload initiation failed (${start.status}). No automatic retry.`,
        );
      const target = start.headers.get("x-goog-upload-url");
      if (
        !target ||
        new URL(target).origin !== "https://googleads.googleapis.com"
      )
        throw new Error(
          "Unexpected Google upload URL; no bytes or credentials sent.",
        );
      const uploaded = await fetch(target, {
        method: "PUT",
        redirect: "manual",
        headers: {
          ...headers,
          "content-type": a.mimeType,
          "X-Goog-Upload-Offset": "0",
          "X-Goog-Upload-Command": "upload, finalize",
        },
        body: Uint8Array.from(binary, (c) => c.charCodeAt(0)),
      });
      if (!uploaded.ok) {
        const error: any = await uploaded.json().catch(() => ({}));
        throw new Error(
          `Google video upload failed (${uploaded.status}): ${String(error.error?.message ?? "unknown error").slice(0, 700)}. Inspect you_tube_video_upload before retrying.`,
        );
      }
      const response: any = await uploaded.json();
      if (
        !String(response.resourceName).startsWith(
          `customers/${cid}/youTubeVideoUploads/`,
        )
      )
        throw new Error(
          "Google did not return an owned video upload resource. Inspect uploads before retrying.",
        );
      return result({
        applied: true,
        planHash,
        resourceName: response.resourceName,
        uploadId: String(response.resourceName).split("/").pop(),
        visibility: "UNLISTED",
        nextAction:
          "Query you_tube_video_upload.state and video_id; wait for PROCESSED before creating the video asset.",
      });
    },
  );
  c.tool(
    "google_ads_remove_video_upload",
    "Remove a video upload owned by the selected ad account. Deletes the uploaded YouTube video and can break ads referencing it. Preview and matching expectedPlanHash required. Google marks title/description immutable; this tool does not pretend to edit them.",
    { ...common, uploadId: z.string().regex(/^\d+$/) },
    async (a) => {
      const cid = a.customerId.replace(/-/g, "");
      if (!/^\d{10}$/.test(cid))
        throw new Error("Use a ten-digit customer ID.");
      const manager = (a.loginCustomerId ?? config.loginCustomerId)?.replace(
        /-/g,
        "",
      );
      const resourceName = `customers/${cid}/youTubeVideoUploads/${a.uploadId}`;
      const planHash = await digest({
        customerId: cid,
        currency: a.currency,
        manager: manager ?? null,
        testAccountOnly: a.testAccountOnly === true,
        remove: resourceName,
      });
      if (!a.confirm)
        return result({ applied: false, planHash, remove: resourceName });
      if (a.expectedPlanHash !== planHash)
        throw new Error(
          "Preview this exact removal first and supply expectedPlanHash.",
        );
      const { api } = await googleSession(
        config,
        cid,
        a.currency,
        a.testAccountOnly,
        manager,
      );
      return result({
        applied: true,
        planHash,
        result: await api("youTubeVideoUploads:remove", {
          resourceNames: [resourceName],
        }),
      });
    },
  );
}

export function googleSendTo(snippets: unknown): { sendTo: string; conversionId: string; label: string } | null {
  for (const snippet of Array.isArray(snippets) ? snippets : []) {
    const text = String((snippet as Row)?.eventSnippet ?? "");
    const match = text.match(/send_to['"]?\s*:\s*['"](AW-(\d+)\/([A-Za-z0-9_-]+))['"]/);
    if (match) return { sendTo: match[1], conversionId: match[2], label: match[3] };
  }
  return null;
}

function registerGoogleConversionWrites(c: Collector, config: Record<string, string>) {
  const shape = {
    customerId: z.string().regex(/^[\d-]+$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    name: z.string().trim().min(1).max(100).describe("Exact conversion action name, unique in this customer."),
    category: z.enum(["SIGNUP", "LEAD", "SUBMIT_LEAD_FORM", "PURCHASE", "SUBSCRIBE_PAID", "BEGIN_CHECKOUT", "PAGE_VIEW", "CONTACT", "DEFAULT"]).describe("Native conversion category, for example SIGNUP for an account creation."),
    countingType: z.enum(["ONE_PER_CLICK", "MANY_PER_CLICK"]).default("ONE_PER_CLICK").describe("ONE_PER_CLICK counts one conversion per ad click, the usual choice for sign-ups and leads."),
    primaryForGoal: z.boolean().default(false).describe("True makes the action primary, so campaigns bidding on its category optimize for it. False keeps it secondary: reported in All conversions, outside bidding."),
    defaultValue: z.number().nonnegative().max(1_000_000).optional().describe("Optional default conversion value in major units of currency."),
    loginCustomerId: z.string().regex(/^[\d-]+$/).optional(),
    testAccountOnly: z.boolean().optional(),
    validateOnly: z.boolean().optional(),
    confirm: z.boolean().optional(),
    expectedPlanHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  };
  c.tool(
    "google_ads_create_conversion_action",
    "Create a WEBPAGE conversion action for a website tag (gtag) in the selected customer, then read back its tag snippet: sendTo (AW-ID/label) is what the site fires. Google has no paused state for conversion actions: it is created ENABLED and secondary (outside bidding) unless primaryForGoal is true. Installs no website code and uploads no conversion. The customer must hold its own conversions (not a manager's cross-account tracking). Preview returns planHash; validateOnly asks Google; confirm requires the matching expectedPlanHash. No automatic retry: after an uncertain result, look the name up with google_ads_get_conversion_actions.",
    shape,
    async (raw) => {
      const a = z.object(shape).strict().parse(raw);
      const cid = a.customerId.replace(/-/g, "");
      if (!/^\d{10}$/.test(cid)) throw new Error("Use a ten-digit customer ID.");
      const manager = (a.loginCustomerId ?? config.loginCustomerId)?.replace(/-/g, "");
      const create: Row = {
        name: a.name, type: "WEBPAGE", category: a.category, status: "ENABLED",
        countingType: a.countingType, primaryForGoal: a.primaryForGoal,
        valueSettings: a.defaultValue !== undefined
          ? { defaultValue: a.defaultValue, defaultCurrencyCode: a.currency, alwaysUseDefaultValue: true }
          : { defaultValue: 0, defaultCurrencyCode: a.currency, alwaysUseDefaultValue: false },
      };
      const planHash = await digest({ customerId: cid, currency: a.currency, manager: manager ?? null, testAccountOnly: a.testAccountOnly === true, conversionAction: create });
      if (!a.confirm && !a.validateOnly)
        return result({ applied: false, planHash, customerId: cid, currency: a.currency, create, nextAction: "Review this action, then repeat with validateOnly:true or confirm:true and this planHash as expectedPlanHash." });
      if (a.confirm && !a.validateOnly && a.expectedPlanHash !== planHash)
        throw new Error("Preview this exact conversion action first and provide its matching expectedPlanHash.");
      let sent = false;
      try {
        const { api } = await googleSession(config, cid, a.currency, a.testAccountOnly === true, manager);
        const tracking = (await api("googleAds:search", { query: "SELECT customer.conversion_tracking_setting.google_ads_conversion_customer, customer.conversion_tracking_setting.conversion_tracking_id FROM customer" })).results?.[0]?.customer?.conversionTrackingSetting ?? {};
        const owner = String(tracking.googleAdsConversionCustomer ?? "").split("/").pop();
        if (owner && owner !== cid)
          throw new Error(`Conversions of this customer are tracked by ${owner} (cross-account tracking). Create the action there; nothing was created.`);
        sent = true;
        const response = await api("conversionActions:mutate", { operations: [{ create }], validateOnly: a.validateOnly === true });
        if (a.validateOnly) return result({ applied: false, validatedByGoogle: true, planHash, customerId: cid });
        const resourceName = String(response.results?.[0]?.resourceName ?? "");
        if (!resourceName.startsWith(`customers/${cid}/conversionActions/`))
          return { isError: true, ...result({ applied: "unknown", outcome: "unknown", retrySafe: false, planHash, error: "Google did not return the created conversion action. Look its name up before any retry.", result: response }) };
        let verification: Row;
        try {
          const row = (await api("googleAds:search", { query: `SELECT conversion_action.id, conversion_action.name, conversion_action.type, conversion_action.status, conversion_action.category, conversion_action.primary_for_goal, conversion_action.tag_snippets FROM conversion_action WHERE conversion_action.resource_name = '${resourceName}' LIMIT 1` })).results?.[0]?.conversionAction ?? {};
          const tag = googleSendTo(row.tagSnippets);
          verification = { confirmed: row.name === a.name && row.type === "WEBPAGE", status: row.status, category: row.category, primaryForGoal: row.primaryForGoal, ...(tag ?? { tagSnippet: "not_returned" }) };
        } catch {
          verification = { confirmed: false, message: "Created, but the readback failed. Read the action by its ID; do not recreate it." };
        }
        return result({ applied: true, planHash, customerId: cid, resourceName, conversionActionId: resourceName.split("/").pop(), conversionTrackingId: tracking.conversionTrackingId, verification });
      } catch (e) {
        const limited = !a.validateOnly && e instanceof GoogleAdsHttpError ? googleRateLimited(e.status, e.errors, { planHash, customerId: cid }) : undefined;
        if (limited) return limited;
        const refused = !sent || (e instanceof GoogleAdsHttpError && e.status >= 400 && e.status < 500);
        if (!refused) throw e;
        return { isError: true, ...result({ applied: false, outcome: "rejected", retrySafe: false, planHash, customerId: cid, error: (e as Error).message, ...(e instanceof GoogleAdsHttpError ? { httpStatus: e.status, errors: e.errors } : {}) }) };
      }
    },
  );
}

function googleRefusal(e: unknown, sent: boolean, extra: Row = {}) {
  const refused = !sent || (e instanceof GoogleAdsHttpError && e.status >= 400 && e.status < 500);
  if (!refused) throw e;
  return { isError: true, ...result({ applied: false, outcome: "rejected", retrySafe: false, error: (e as Error).message, ...(e instanceof GoogleAdsHttpError ? { httpStatus: e.status, errors: e.errors } : {}), ...extra }) };
}
function customerMatchAdvice(e: unknown): Row {
  const codes = JSON.stringify(e instanceof GoogleAdsHttpError ? e.errors : []);
  if (codes.includes("CUSTOMER_NOT_ALLOWLISTED_FOR_THIS_FEATURE"))
    return { nextAction: "Since 1 April 2026 Google refuses Customer Match through the Google Ads API for developer tokens without Customer Match activity between 1 October 2025 and 31 March 2026. Members then go through the Data Manager API, which needs the https://www.googleapis.com/auth/datamanager scope on the Google connection. Nothing was uploaded." };
  if (codes.includes("CUSTOMER_NOT_ACCEPTED_CUSTOMER_DATA_TERMS"))
    return { nextAction: "The account has not accepted Google's Customer Match terms. The account owner accepts them in Google Ads (Tools, Audience manager) before any upload. Nothing was uploaded." };
  return {};
}

const DATA_MANAGER = "https://datamanager.googleapis.com/v1";
export const DATA_MANAGER_SCOPE = "https://www.googleapis.com/auth/datamanager";
export const DATA_MANAGER_RECONNECT = "/oauth/google_ads/start?dataManager=1";
export const DATA_MANAGER_RECONNECTION = `Customer Match goes through Google's Data Manager API, and this Google Ads connection has not granted its permission (${DATA_MANAGER_SCOPE}). An owner or admin reconnects Google Ads from the dashboard at ${DATA_MANAGER_RECONNECT}, accepts the Data Manager permission on Google's screen, then retries.`;
const DATA_MANAGER_MISSING = `${DATA_MANAGER_RECONNECTION} Nothing was uploaded.`;

class DataManagerHttpError extends Error {
  constructor(readonly status: number, readonly reason: string | undefined, readonly violations: Row[], message: string) {
    super(message);
  }
}
const withoutDigests = (text: string) => text.replace(/\b[a-f0-9]{64}\b/gi, "[sha256]");

async function dataManager(accessToken: string, path: string, body?: unknown, loginAccount?: string): Promise<Row> {
  const r = await fetch(`${DATA_MANAGER}/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(loginAccount ? { "login-account": `accountTypes/GOOGLE_ADS/accounts/${loginAccount}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const x: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    const details: Row[] = Array.isArray(x.error?.details) ? x.error.details : [];
    const violations = details.flatMap((d) => (Array.isArray(d.fieldViolations) ? d.fieldViolations : [])).slice(0, 20)
      .map((v: Row) => ({ field: v.field, reason: v.reason, description: typeof v.description === "string" ? withoutDigests(v.description) : undefined }));
    const message = withoutDigests(`Data Manager API: ${x.error?.status ?? r.status}${x.error?.message ? `, ${x.error.message}` : ""}`).slice(0, 2000);
    throw new DataManagerHttpError(r.status, details.find((d) => typeof d.reason === "string")?.reason, violations, message);
  }
  return x;
}

const scopeMissing = (e: DataManagerHttpError) =>
  e.status === 403 && (e.reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" || /insufficient authentication scopes/i.test(e.message));
function dataManagerAdvice(e: DataManagerHttpError): Row {
  if (scopeMissing(e)) return { nextAction: DATA_MANAGER_MISSING };
  if (e.reason === "SERVICE_DISABLED")
    return { nextAction: "The Data Manager API is not enabled in the Google Cloud project of this connection's OAuth client. Enable it there, wait a few minutes, then retry. Nothing was uploaded." };
  return {};
}

const numericId = z.string().regex(/^\d+$/);
const stringRule = z.object({
  operator: z.enum(["CONTAINS", "EQUALS", "STARTS_WITH", "ENDS_WITH", "NOT_CONTAINS", "NOT_EQUALS", "NOT_STARTS_WITH", "NOT_ENDS_WITH"]).describe("Native string operator applied to the visited page URL."),
  value: z.string().trim().min(1).max(1000).refine((v) => !/["'\t\n\r()]/.test(v), "URL rule values cannot contain quotes, tabs, newlines or parentheses.").describe("URL fragment or full URL, for example example.com/pricing."),
}).strict();

export function googleUserList(cid: string, a: Row): Row {
  const unexpected = (keys: string[]) => {
    const found = keys.filter((k) => a[k] !== undefined);
    if (found.length) throw new Error(`${found.join(", ")} ${found.length > 1 ? "do" : "does"} not apply to a ${a.kind} list.`);
  };
  const base: Row = { name: a.name, ...(a.description ? { description: a.description } : {}), membershipStatus: "OPEN" };
  const urlGroups = (rules: Row[], all: boolean) => {
    const items = rules.map((r) => ({ name: "url__", stringRuleItem: { operator: r.operator, value: r.value } }));
    return all ? [{ ruleItems: items }] : items.map((item) => ({ ruleItems: [item] }));
  };
  if (a.kind === "website_visitors") {
    unexpected(["uploadKeyType", "rules", "seedUserListIds", "expansionLevel", "countryCodes"]);
    if (!a.urlRules?.length) throw new Error("A website visitors list needs urlRules.");
    return { ...base, membershipLifeSpan: String(a.membershipLifeSpanDays ?? 30), ruleBasedUserList: {
      ...(a.prepopulate ? { prepopulationStatus: "REQUESTED" } : {}),
      flexibleRuleUserList: {
        inclusiveRuleOperator: "AND",
        inclusiveOperands: [{ rule: { ruleItemGroups: urlGroups(a.urlRules, a.urlMatch !== "ANY") }, ...(a.lookbackWindowDays ? { lookbackWindowDays: String(a.lookbackWindowDays) } : {}) }],
        exclusiveOperands: a.excludeUrlRules?.length ? [{ rule: { ruleItemGroups: urlGroups(a.excludeUrlRules, false) } }] : [],
      } } };
  }
  unexpected(["urlRules", "urlMatch", "excludeUrlRules", "lookbackWindowDays", "prepopulate"]);
  if (a.kind === "customer_match") {
    unexpected(["rules", "seedUserListIds", "expansionLevel", "countryCodes"]);
    if (!a.uploadKeyType) throw new Error("A customer match list needs uploadKeyType: CONTACT_INFO for emails and phones, CRM_ID for your own user IDs.");
    return { ...base, membershipLifeSpan: String(a.membershipLifeSpanDays ?? 540), crmBasedUserList: { uploadKeyType: a.uploadKeyType, dataSourceType: "FIRST_PARTY" } };
  }
  unexpected(["uploadKeyType", "membershipLifeSpanDays"]);
  if (a.kind === "combined") {
    unexpected(["seedUserListIds", "expansionLevel", "countryCodes"]);
    if (!a.rules?.length) throw new Error("A combined list needs rules.");
    return { ...base, logicalUserList: { rules: a.rules.map((r: Row) => ({ operator: r.operator, ruleOperands: r.userListIds.map((id: string) => ({ userList: `customers/${cid}/userLists/${id}` })) })) } };
  }
  unexpected(["rules"]);
  if (!a.seedUserListIds?.length || !a.expansionLevel || !a.countryCodes?.length) throw new Error("A lookalike list needs seedUserListIds, expansionLevel and countryCodes.");
  return { ...base, lookalikeUserList: { seedUserListIds: a.seedUserListIds, expansionLevel: a.expansionLevel, countryCodes: a.countryCodes } };
}

export async function googleUserIdentifiers(member: ContactMember): Promise<Row[]> {
  const ids: Row[] = [];
  if (member.email !== undefined) ids.push({ emailAddress: await sha256Hex(normalizeEmail(member.email.replace(/\s+/g, ""), true)) });
  if (member.phone !== undefined) ids.push({ phoneNumber: await sha256Hex(e164(member.phone)) });
  return ids;
}

function registerGoogleAudienceWrites(c: Collector, config: Record<string, string>) {
  const common = {
    customerId: z.string().regex(/^[\d-]+$/).describe("Selected Google Ads customer ID, not the manager account."),
    currency: z.string().regex(/^[A-Z]{3}$/).describe("Actual account currency as a three-letter ISO code; verified natively before writes."),
    loginCustomerId: z.string().regex(/^[\d-]+$/).optional().describe("Optional MCC ID; defaults to the selected account's inferred manager."),
    testAccountOnly: z.boolean().optional().describe("Require customer.test_account=true before writing."),
    confirm: z.boolean().optional().describe("Apply only when true and expectedPlanHash matches the exact preview."),
    expectedPlanHash: z.string().regex(/^[a-f0-9]{64}$/).optional().describe("SHA-256 planHash from the preview of this exact request, required for application."),
  };
  const validateOnly = { validateOnly: z.boolean().optional().describe("Ask Google to validate without creating. Takes priority over confirm.") };
  const manager = (a: Row) => (a.loginCustomerId ?? config.loginCustomerId)?.replace(/-/g, "") as string | undefined;
  const session = (a: Row, cid: string) => googleSession(config, cid, a.currency, a.testAccountOnly === true, manager(a));
  const customer = (raw: string) => { const cid = raw.replace(/-/g, ""); if (!/^\d{10}$/.test(cid)) throw new Error("Use a ten-digit customer ID."); return cid; };

  const listShape = {
    ...common, ...validateOnly,
    name: z.string().trim().min(1).max(255).describe("Unique user list name in this customer."),
    description: z.string().trim().max(1000).optional().describe("Optional description of the list."),
    kind: z.enum(["website_visitors", "customer_match", "combined", "lookalike"]).describe("website_visitors: rule on the URLs seen by the account's Google tag. customer_match: CRM-based list, filled with google_ads_upload_customer_match. combined: ALL, ANY or NONE of existing lists. lookalike: Demand Gen segment grown from seed lists."),
    membershipLifeSpanDays: z.number().int().min(1).max(540).optional().describe("Days a member stays on the list after their last addition (website visitors 30 by default, customer match 540)."),
    urlRules: z.array(stringRule).min(1).max(10).optional().describe("website_visitors: URL rules of the visitors to include."),
    urlMatch: z.enum(["ALL", "ANY"]).optional().describe("website_visitors: ALL requires every URL rule (default), ANY accepts one of them."),
    excludeUrlRules: z.array(stringRule).min(1).max(10).optional().describe("website_visitors: URL rules of visitors to leave out, for example the confirmation page."),
    lookbackWindowDays: z.number().int().min(1).max(540).optional().describe("website_visitors: only visits in the last N days count."),
    prepopulate: z.boolean().optional().describe("website_visitors: true asks Google to add matching visitors of the last 30 days (Display only)."),
    uploadKeyType: z.enum(["CONTACT_INFO", "CRM_ID"]).optional().describe("customer_match: CONTACT_INFO for hashed emails and phones, CRM_ID for your own user IDs."),
    rules: z.array(z.object({
      operator: z.enum(["ALL", "ANY", "NONE"]).describe("ALL: on every list. ANY: on at least one. NONE: on none of them."),
      userListIds: z.array(numericId).min(1).max(20).describe("Numeric IDs of existing user lists in this customer."),
    }).strict()).min(1).max(10).optional().describe("combined: rules ANDed together, each one an operator over existing lists."),
    seedUserListIds: z.array(numericId).min(1).max(10).optional().describe("lookalike: numeric IDs of the first-party seed lists."),
    expansionLevel: z.enum(["NARROW", "BALANCED", "BROAD"]).optional().describe("lookalike: size of the segment, from closest to broadest."),
    countryCodes: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(20).optional().describe("lookalike: two-letter countries of the segment."),
  };
  c.tool(
    "google_ads_create_user_list",
    "Create a Google Ads user list (audience segment) in the selected customer: website visitors from URL rules on the account's Google tag, a Customer Match (CRM) list filled with google_ads_upload_customer_match, a combination of existing lists (ALL, ANY, NONE) or a Demand Gen lookalike. Use it by resource name in google_ads_apply_plan: adGroupCriterion.userList on Search and Display (negative:true excludes), or an Audience userList segment for Demand Gen groups and Performance Max signals. A list serves only once Google counts enough active members. Preview returns planHash; validateOnly asks Google; confirm requires the matching expectedPlanHash. No automatic retry: after an uncertain result, read user_list by name with google_ads_run_gaql.",
    listShape,
    async (raw) => {
      const a = z.object(listShape).strict().parse(raw);
      const cid = customer(a.customerId);
      const create = googleUserList(cid, a);
      const planHash = await digest({ customerId: cid, currency: a.currency, manager: manager(a) ?? null, testAccountOnly: a.testAccountOnly === true, userList: create });
      if (!a.confirm && !a.validateOnly)
        return result({ applied: false, planHash, customerId: cid, create, nextAction: "Review this list, then repeat with validateOnly:true or confirm:true and this planHash as expectedPlanHash." });
      if (a.confirm && !a.validateOnly && a.expectedPlanHash !== planHash)
        throw new Error("Preview this exact user list first and provide its matching expectedPlanHash.");
      let sent = false;
      try {
        const { api } = await session(a, cid);
        sent = true;
        const response = await api("userLists:mutate", { operations: [{ create }], validateOnly: a.validateOnly === true });
        if (a.validateOnly) return result({ applied: false, validatedByGoogle: true, planHash, customerId: cid });
        const resourceName = String(response.results?.[0]?.resourceName ?? "");
        if (!resourceName.startsWith(`customers/${cid}/userLists/`))
          return { isError: true, ...result({ applied: "unknown", outcome: "unknown", retrySafe: false, planHash, error: "Google did not return the created user list. Look its name up before any retry.", result: response }) };
        let verification: Row;
        try {
          const row = (await api("googleAds:search", { query: `SELECT user_list.id, user_list.name, user_list.type, user_list.membership_status, user_list.eligible_for_search, user_list.eligible_for_display, user_list.size_range_for_search FROM user_list WHERE user_list.resource_name = '${resourceName}' LIMIT 1` })).results?.[0]?.userList ?? {};
          verification = { confirmed: row.name === a.name, type: row.type, membershipStatus: row.membershipStatus, eligibleForSearch: row.eligibleForSearch, eligibleForDisplay: row.eligibleForDisplay, sizeRangeForSearch: row.sizeRangeForSearch };
        } catch {
          verification = { confirmed: false, message: "Created, but the readback failed. Read the list by its ID; do not recreate it." };
        }
        return result({ applied: true, planHash, customerId: cid, resourceName, userListId: resourceName.split("/").pop(), verification });
      } catch (e) {
        return googleRefusal(e, sent, { planHash, customerId: cid, ...(a.kind === "customer_match" ? customerMatchAdvice(e) : {}) });
      }
    },
  );

  const uploadShape = {
    ...common,
    validateOnly: z.boolean().optional().describe("Ask Google to validate without uploading. Takes priority over confirm."),
    userListId: numericId.describe("Numeric ID of a CONTACT_INFO Customer Match list owned by this customer."),
    operation: z.enum(["add", "remove"]).default("add").describe("add uploads members; remove takes them off the list."),
    members: z.array(contactMember).min(1).max(100).describe("People who agreed to it: an email and/or an international phone each. The server normalizes and hashes them with SHA-256; raw values are never sent to Google, returned or logged."),
    consent: z.object({
      adUserData: z.enum(["GRANTED", "DENIED"]).describe("Consent of these people to send their data to Google for advertising."),
      adPersonalization: z.enum(["GRANTED", "DENIED"]).describe("Consent of these people to personalized advertising."),
    }).strict().describe("Consent of the uploaded people, required by Google for EEA users. DENIED means Google does not use them."),
    acceptCustomerMatchTerms: z.literal(true).optional().describe("true only when the account owner accepts Google's Customer Match terms (support.google.com/adspolicy/answer/6299717). Required to add members."),
  };
  c.tool(
    "google_ads_upload_customer_match",
    "Add or remove Customer Match members on a CONTACT_INFO user list of the selected customer, in one request to Google's Data Manager API, which Google requires for Customer Match since 1 April 2026. It needs the Data Manager permission on the Google Ads connection; without it the answer gives the reconnection link. Emails and international phones are normalized and SHA-256 hashed by the server as Google documents; the preview and the answer carry counts, never the values. Adding states consent and needs acceptCustomerMatchTerms. Preview returns planHash; validateOnly asks Google; confirm requires the matching expectedPlanHash. Google processes the request asynchronously: read it with google_ads_get_customer_match_status. No automatic retry.",
    uploadShape,
    async (raw) => {
      const a = z.object(uploadShape).strict().parse(raw);
      const cid = customer(a.customerId);
      const userList = `customers/${cid}/userLists/${a.userListId}`;
      const adding = a.operation === "add";
      const login = manager(a);
      const counts = { members: a.members.length, emails: a.members.filter((m) => m.email !== undefined).length, phones: a.members.filter((m) => m.phone !== undefined).length };
      const destination = { operatingAccount: { accountType: "GOOGLE_ADS", accountId: cid }, ...(login && login !== cid ? { loginAccount: { accountType: "GOOGLE_ADS", accountId: login } } : {}), productDestinationId: a.userListId };
      const consent = { adUserData: `CONSENT_${a.consent.adUserData}`, adPersonalization: `CONSENT_${a.consent.adPersonalization}` };
      const request = {
        destinations: [destination],
        audienceMembers: await Promise.all(a.members.map(async (m) => ({ compositeData: { userData: { userIdentifiers: await googleUserIdentifiers(m) } } }))),
        encoding: "HEX",
        ...(adding ? { consent, termsOfService: { customerMatchTermsOfServiceStatus: "ACCEPTED" } } : {}),
      };
      const planHash = await digest({ api: "data_manager", currency: a.currency, testAccountOnly: a.testAccountOnly === true, operation: a.operation, acceptCustomerMatchTerms: adding && a.acceptCustomerMatchTerms === true, request });
      const terms = !adding ? "not needed to remove" : a.acceptCustomerMatchTerms ? "accepted by the account owner for this upload" : "required: repeat with acceptCustomerMatchTerms:true once the account owner accepts them";
      const summary = { customerId: cid, userList, operation: a.operation, destination, ...(adding ? { consent: a.consent } : {}), customerMatchTerms: terms, ...counts };
      if (!a.confirm && !a.validateOnly)
        return result({ applied: false, planHash, ...summary, hashing: "SHA-256, hex, of the lowercase email without whitespace (gmail.com without dots or +suffix) and of the E.164 phone",
          nextAction: "Review the counts, consent and terms, then repeat with validateOnly:true or confirm:true and this planHash as expectedPlanHash." });
      if (adding && a.acceptCustomerMatchTerms !== true)
        throw new Error("Adding members states that the account owner accepted Google's Customer Match terms: set acceptCustomerMatchTerms:true only once they have. Nothing was uploaded.");
      if (a.confirm && !a.validateOnly && a.expectedPlanHash !== planHash) throw new Error("Preview this exact upload first and provide its matching expectedPlanHash.");
      let sent = false;
      try {
        const { api, scopes, accessToken } = await session(a, cid);
        if (scopes && !scopes.includes(DATA_MANAGER_SCOPE))
          return { isError: true, ...result({ applied: false, outcome: "rejected", retrySafe: false, planHash, customerId: cid, error: "This Google Ads connection has not granted the Data Manager permission.", nextAction: DATA_MANAGER_MISSING }) };
        const list = (await api("googleAds:search", { query: `SELECT user_list.type, user_list.read_only, user_list.access_reason, user_list.crm_based_user_list.upload_key_type FROM user_list WHERE user_list.resource_name = '${userList}' LIMIT 1` })).results?.[0]?.userList;
        if (!list || list.type !== "CRM_BASED" || list.readOnly === true || list.accessReason !== "OWNED" || list.crmBasedUserList?.uploadKeyType !== "CONTACT_INFO")
          throw new Error("This user list is not an owned CONTACT_INFO Customer Match list of the customer. Nothing was uploaded.");
        sent = true;
        const response = await dataManager(accessToken, adding ? "audienceMembers:ingest" : "audienceMembers:remove", { ...request, validateOnly: a.validateOnly === true });
        if (a.validateOnly) return result({ applied: false, validatedByGoogle: true, planHash, ...summary, ...(response.fieldWarnings?.length ? { fieldWarnings: response.fieldWarnings.length } : {}) });
        const requestId = typeof response.requestId === "string" ? response.requestId : "";
        if (!requestId)
          return { isError: true, ...result({ applied: "unknown", outcome: "unknown", retrySafe: false, planHash, customerId: cid, error: "Google accepted the request without a requestId. Read the list with google_ads_get_customer_match_status before any retry." }) };
        return result({ applied: true, planHash, ...summary, requestId, ...(response.fieldWarnings?.length ? { fieldWarnings: response.fieldWarnings.length } : {}),
          nextAction: "Google processes the request asynchronously, often within 30 minutes and up to 24 hours. Read its status and the list size with google_ads_get_customer_match_status (userListId, requestId); a list serves only once it has enough active members." });
      } catch (e) {
        if (e instanceof DataManagerHttpError && e.status >= 400 && e.status < 500)
          return { isError: true, ...result({ applied: false, outcome: "rejected", retrySafe: false, planHash, customerId: cid, error: e.message, httpStatus: e.status, ...(e.reason ? { reason: e.reason } : {}), ...(e.violations.length ? { violations: e.violations } : {}), ...dataManagerAdvice(e) }) };
        if (e instanceof DataManagerHttpError) throw e;
        return googleRefusal(e, sent, { planHash, customerId: cid });
      }
    },
  );

  const audienceShape = {
    ...common, ...validateOnly,
    name: z.string().trim().min(1).max(255).describe("Unique custom segment name in this customer."),
    description: z.string().trim().max(1000).optional().describe("Optional description of the segment."),
    type: z.enum(["AUTO", "SEARCH"]).default("AUTO").describe("AUTO lets Google read the members as interests or intent; SEARCH matches people by what they searched on Google."),
    keywords: z.array(z.string().trim().min(1).max(80)).max(100).optional().describe("Keywords or phrases of the people to reach, at most 10 words each."),
    urls: z.array(z.string().url().startsWith("http").max(2048)).max(100).optional().describe("Web pages whose content these people are interested in."),
    apps: z.array(z.string().regex(/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/)).max(100).optional().describe("Android package names of apps these people use."),
  };
  c.tool(
    "google_ads_create_custom_audience",
    "Create a custom segment (CustomAudience) from keywords, URLs and Android apps in the selected customer. Use it by resource name in google_ads_apply_plan: adGroupCriterion.customAudience on Display, or an Audience customAudience segment for Demand Gen groups and Performance Max signals. Preview returns planHash; validateOnly asks Google; confirm requires the matching expectedPlanHash. No automatic retry: after an uncertain result, read custom_audience by name with google_ads_run_gaql.",
    audienceShape,
    async (raw) => {
      const a = z.object(audienceShape).strict().parse(raw);
      const cid = customer(a.customerId);
      const members = [
        ...(a.keywords ?? []).map((keyword) => ({ memberType: "KEYWORD", keyword })),
        ...(a.urls ?? []).map((url) => ({ memberType: "URL", url })),
        ...(a.apps ?? []).map((app) => ({ memberType: "APP", app })),
      ];
      if (!members.length) throw new Error("A custom segment needs keywords, urls or apps.");
      if (members.length > 100) throw new Error("Use at most 100 members in one custom segment.");
      const create = { name: a.name, ...(a.description ? { description: a.description } : {}), type: a.type, members };
      const planHash = await digest({ customerId: cid, currency: a.currency, manager: manager(a) ?? null, testAccountOnly: a.testAccountOnly === true, customAudience: create });
      if (!a.confirm && !a.validateOnly)
        return result({ applied: false, planHash, customerId: cid, create, nextAction: "Review this segment, then repeat with validateOnly:true or confirm:true and this planHash as expectedPlanHash." });
      if (a.confirm && !a.validateOnly && a.expectedPlanHash !== planHash)
        throw new Error("Preview this exact custom segment first and provide its matching expectedPlanHash.");
      let sent = false;
      try {
        const { api } = await session(a, cid);
        sent = true;
        const response = await api("customAudiences:mutate", { operations: [{ create }], validateOnly: a.validateOnly === true });
        if (a.validateOnly) return result({ applied: false, validatedByGoogle: true, planHash, customerId: cid });
        const resourceName = String(response.results?.[0]?.resourceName ?? "");
        if (!resourceName.startsWith(`customers/${cid}/customAudiences/`))
          return { isError: true, ...result({ applied: "unknown", outcome: "unknown", retrySafe: false, planHash, error: "Google did not return the created segment. Look its name up before any retry.", result: response }) };
        return result({ applied: true, planHash, customerId: cid, resourceName, customAudienceId: resourceName.split("/").pop() });
      } catch (e) {
        return googleRefusal(e, sent, { planHash, customerId: cid });
      }
    },
  );
}

const RECOMMENDATION_NAME = /^customers\/\d{10}\/recommendations\/[A-Za-z0-9_~.-]{1,200}$/;
const googleCid = (raw: string) => {
  const cid = raw.replace(/-/g, "");
  if (!/^\d{10}$/.test(cid)) throw new Error("Use a ten-digit customer ID.");
  return cid;
};
function registerGoogleRecommendationWrites(c: Collector, config: Record<string, string>) {
  const shape = {
    customerId: z.string().regex(/^[\d-]+$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    resourceNames: z.array(z.string().regex(RECOMMENDATION_NAME)).min(1).max(100).describe("Recommendation resource names from google_ads_get_recommendations, all of this customer."),
    loginCustomerId: z.string().regex(/^[\d-]+$/).optional(),
    testAccountOnly: z.boolean().optional(),
    confirm: z.boolean().optional(),
    expectedPlanHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  };
  c.tool(
    "google_ads_dismiss_recommendations",
    "Dismiss recommendations on Google Ads' Recommendations page for the selected customer, as its Dismiss button does: nothing in the campaigns changes, the recommendations leave the page and the optimization score is recalculated. Up to 100 at once, from google_ads_get_recommendations. Preview returns planHash; confirm requires the matching expectedPlanHash. Google may show a similar recommendation again later.",
    shape,
    async (raw) => {
      const a = z.object(shape).strict().parse(raw);
      const cid = googleCid(a.customerId);
      const names = [...new Set(a.resourceNames)];
      if (names.some((n) => !n.startsWith(`customers/${cid}/`))) throw new Error("Every recommendation must belong to the selected customer. Nothing was dismissed.");
      const manager = (a.loginCustomerId ?? config.loginCustomerId)?.replace(/-/g, "");
      const planHash = await digest({ customerId: cid, currency: a.currency, manager: manager ?? null, testAccountOnly: a.testAccountOnly === true, dismiss: names });
      if (!a.confirm)
        return result({ applied: false, planHash, customerId: cid, dismiss: names, nextAction: "Review these recommendations, then repeat with confirm:true and this planHash as expectedPlanHash." });
      if (a.expectedPlanHash !== planHash) throw new Error("Preview these exact recommendations first and provide the matching expectedPlanHash.");
      let sent = false;
      try {
        const { api } = await googleSession(config, cid, a.currency, a.testAccountOnly === true, manager);
        sent = true;
        const response = await api("recommendations:dismiss", { operations: names.map((resourceName) => ({ resourceName })), partialFailure: true });
        const done: string[] = (response.results ?? []).map((r: Row) => String(r.resourceName ?? "")).filter((n: string) => names.includes(n));
        const failures = response.partialFailureError ? { message: response.partialFailureError.message } : undefined;
        let verification: Row;
        try {
          const read = await api("googleAds:search", { query: `SELECT recommendation.resource_name, recommendation.dismissed FROM recommendation WHERE recommendation.resource_name IN (${names.map((n) => `'${n}'`).join(", ")})` });
          const still = (read.results ?? []).filter((x: Row) => x.recommendation?.dismissed !== true).map((x: Row) => x.recommendation.resourceName);
          verification = { confirmed: still.length === 0, ...(still.length ? { notDismissed: still } : {}) };
        } catch {
          verification = { confirmed: false, message: "Dismissed, but the readback failed. Read the recommendations again; dismissing twice changes nothing." };
        }
        return result({ applied: done.length > 0, planHash, customerId: cid, dismissed: done, ...(done.length < names.length ? { notDismissedByThisCall: names.filter((n) => !done.includes(n)) } : {}), ...(failures ? { partialFailure: failures } : {}), verification });
      } catch (e) {
        const limited = e instanceof GoogleAdsHttpError ? googleRateLimited(e.status, e.errors, { planHash, customerId: cid }) : undefined;
        if (limited) return limited;
        return googleRefusal(e, sent, { planHash, customerId: cid });
      }
    },
  );
}

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/;
const MAX_EVENT_MS = 14 * 24 * 3600 * 1000;
const EVENT_NAME = /^customers\/(\d{10})\/(biddingSeasonalityAdjustments|biddingDataExclusions)\/\d{1,20}$/;
type EventKind = "seasonality" | "exclusion";
const EVENT = {
  seasonality: { path: "biddingSeasonalityAdjustments", table: "bidding_seasonality_adjustment", channels: ["SEARCH", "SHOPPING", "DISPLAY", "DEMAND_GEN"] },
  exclusion: { path: "biddingDataExclusions", table: "bidding_data_exclusion", channels: ["SEARCH", "SHOPPING", "DISPLAY"] },
} as const;

export function googleEventWindow(start: string, end: string) {
  const parse = (v: string, label: string) => {
    const m = DATE_TIME.exec(v.trim());
    if (!m) throw new Error(`${label} must be "YYYY-MM-DD" or "YYYY-MM-DD HH:mm:ss", in the account's time zone.`);
    const [, y, mo, d, h = "00", mi = "00", se = "00"] = m;
    const at = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
    const back = new Date(at);
    if (back.getUTCFullYear() !== +y || back.getUTCMonth() !== +mo - 1 || back.getUTCDate() !== +d || +h > 23 || +mi > 59 || +se > 59) throw new Error(`${label} is not a real date and time.`);
    return { text: `${y}-${mo}-${d} ${h}:${mi}:${se}`, at };
  };
  const from = parse(start, "start"), to = parse(end, "end");
  if (to.at <= from.at) throw new Error("end must come after start. Google treats end as exclusive: use the day after the last day.");
  if (to.at - from.at > MAX_EVENT_MS) throw new Error("Google allows at most 14 days per adjustment. Split a longer period into several adjustments.");
  return { startDateTime: from.text, endDateTime: to.text, hours: (to.at - from.at) / 3_600_000 };
}

function registerGoogleBiddingEventWrites(c: Collector, config: Record<string, string>) {
  const common = {
    customerId: z.string().regex(/^[\d-]+$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    loginCustomerId: z.string().regex(/^[\d-]+$/).optional(),
    testAccountOnly: z.boolean().optional(),
    validateOnly: z.boolean().optional(),
    confirm: z.boolean().optional(),
    expectedPlanHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  };
  const target = (kind: EventKind) => ({
    name: z.string().trim().min(1).max(255).describe("Unique name, as it will show in Google Ads' Advanced bid adjustments."),
    description: z.string().max(2048).optional(),
    start: z.string().describe('First moment covered, "YYYY-MM-DD" or "YYYY-MM-DD HH:mm:ss", in the account\'s time zone.'),
    end: z.string().describe('End, exclusive: the day after the last day, "YYYY-MM-DD" or "YYYY-MM-DD HH:mm:ss". At most 14 days after start.'),
    campaignIds: z.array(z.string().regex(/^\d{1,20}$/)).min(1).max(2000).optional().describe("Campaigns it applies to (numeric IDs of this customer). Use this or channels, not both."),
    channels: z.array(z.enum(EVENT[kind].channels as unknown as [string, ...string[]])).min(1).optional().describe(`Every campaign of these types in the account. Google accepts ${EVENT[kind].channels.join(", ")}${kind === "seasonality" ? " (DEMAND_GEN in beta)" : ""}. For Performance Max, list its campaigns in campaignIds. Use this or campaignIds, not both.`),
    devices: z.array(z.enum(["MOBILE", "DESKTOP", "TABLET"])).min(1).optional().describe("Devices it applies to; all devices when omitted."),
  });
  const seasonalityShape = { ...common, ...target("seasonality"),
    conversionRateModifier: z.number().min(0.1).max(10).describe("Expected change of the conversion rate, as a multiplier: 1.3 for +30%, 0.7 for -30%. Between 0.1 and 10."),
  };
  const exclusionShape = { ...common, ...target("exclusion") };

  async function create(kind: EventKind, a: Row) {
    const cid = googleCid(a.customerId);
    if (a.campaignIds && a.channels) throw new Error("Use campaignIds or channels, not both. Nothing was changed.");
    if (!a.campaignIds && !a.channels) throw new Error("Say where it applies: campaignIds, or channels for every campaign of a type. Nothing was changed.");
    const window = googleEventWindow(a.start, a.end);
    const create: Row = {
      name: a.name,
      ...(a.description ? { description: a.description } : {}),
      scope: a.campaignIds ? "CAMPAIGN" : "CHANNEL",
      startDateTime: window.startDateTime,
      endDateTime: window.endDateTime,
      ...(a.campaignIds ? { campaigns: [...new Set<string>(a.campaignIds)].map((id) => `customers/${cid}/campaigns/${id}`) } : { advertisingChannelTypes: [...new Set(a.channels)] }),
      ...(a.devices ? { devices: [...new Set(a.devices)] } : {}),
      ...(kind === "seasonality" ? { conversionRateModifier: a.conversionRateModifier } : {}),
    };
    const manager = (a.loginCustomerId ?? config.loginCustomerId)?.replace(/-/g, "");
    const planHash = await digest({ customerId: cid, currency: a.currency, manager: manager ?? null, testAccountOnly: a.testAccountOnly === true, [kind]: create });
    const what = kind === "seasonality" ? "seasonality adjustment" : "data exclusion";
    if (!a.confirm && !a.validateOnly)
      return result({ applied: false, planHash, customerId: cid, create, durationHours: window.hours,
        nextAction: `Review this ${what}, then repeat with validateOnly:true or confirm:true and this planHash as expectedPlanHash.` });
    if (a.confirm && !a.validateOnly && a.expectedPlanHash !== planHash)
      throw new Error(`Preview this exact ${what} first and provide its matching expectedPlanHash.`);
    let sent = false;
    try {
      const { api } = await googleSession(config, cid, a.currency, a.testAccountOnly === true, manager);
      sent = true;
      const response = await api(`${EVENT[kind].path}:mutate`, { operations: [{ create }], validateOnly: a.validateOnly === true });
      if (a.validateOnly) return result({ applied: false, validatedByGoogle: true, planHash, customerId: cid, create });
      const resourceName = String(response.results?.[0]?.resourceName ?? "");
      if (!EVENT_NAME.test(resourceName) || !resourceName.startsWith(`customers/${cid}/${EVENT[kind].path}/`))
        return { isError: true, ...result({ applied: "unknown", outcome: "unknown", retrySafe: false, planHash, error: `Google did not return the created ${what}. Look its name up before any retry.`, result: response }) };
      const t = EVENT[kind].table;
      let readback: Row | undefined;
      try {
        const read = await api("googleAds:search", { query: `SELECT ${t}.resource_name, ${t}.status, ${t}.scope, ${t}.start_date_time, ${t}.end_date_time${kind === "seasonality" ? `, ${t}.conversion_rate_modifier` : ""} FROM ${t} WHERE ${t}.resource_name = '${resourceName}'` });
        readback = read.results?.[0]?.[kind === "seasonality" ? "biddingSeasonalityAdjustment" : "biddingDataExclusion"];
      } catch { readback = undefined; }
      return result({ applied: true, planHash, customerId: cid, resourceName, ...(readback ? { readback } : { note: "Created; the readback failed. Read it with google_ads_run_gaql before any retry." }) });
    } catch (e) {
      const limited = e instanceof GoogleAdsHttpError ? googleRateLimited(e.status, e.errors, { planHash, customerId: cid }) : undefined;
      if (limited) return limited;
      return googleRefusal(e, sent, { planHash, customerId: cid });
    }
  }

  c.tool(
    "google_ads_create_seasonality_adjustment",
    "Tell Smart Bidding to expect a short change in conversion rate (a sale, Black Friday, a launch), as Google Ads' Tools > Advanced bid adjustments > Seasonality adjustments does. Forward looking: start and end in the future, at most 14 days, ideally 1 to 7. Applies to listed campaigns (any type Google accepts, Performance Max included) or to every campaign of a channel (SEARCH, SHOPPING, DISPLAY, DEMAND_GEN in beta). Google applies it to Target CPA and Target ROAS on Search, Shopping, Display and Demand Gen, and to every bid strategy on Performance Max. Not in a manager account. Preview returns planHash; validateOnly asks Google; confirm requires the matching expectedPlanHash. List existing ones with google_ads_run_gaql FROM bidding_seasonality_adjustment.",
    seasonalityShape,
    async (raw) => create("seasonality", z.object(seasonalityShape).strict().parse(raw)),
  );
  c.tool(
    "google_ads_create_data_exclusion",
    "Tell Smart Bidding to ignore the conversion data of a period that was wrong (a tracking outage, a broken checkout, a test), as Google Ads' Tools > Advanced bid adjustments > Data exclusions does. Backward looking: it may start in the past; at most 14 days. Applies to listed campaigns or to every campaign of a channel (SEARCH, SHOPPING, DISPLAY). At most 500 active per account; not in a manager account. Preview returns planHash; validateOnly asks Google; confirm requires the matching expectedPlanHash. List existing ones with google_ads_run_gaql FROM bidding_data_exclusion.",
    exclusionShape,
    async (raw) => create("exclusion", z.object(exclusionShape).strict().parse(raw)),
  );

  const removeShape = {
    ...common,
    resourceNames: z.array(z.string().regex(EVENT_NAME)).min(1).max(100).describe("Resource names of seasonality adjustments or data exclusions of this customer, from google_ads_run_gaql."),
  };
  c.tool(
    "google_ads_remove_bidding_adjustments",
    "Remove seasonality adjustments or data exclusions of the selected customer, as their Remove action in Google Ads does: Smart Bidding stops applying them. Up to 100 at once. Preview returns planHash; validateOnly asks Google; confirm requires the matching expectedPlanHash.",
    removeShape,
    async (raw) => {
      const a = z.object(removeShape).strict().parse(raw);
      const cid = googleCid(a.customerId);
      const names = [...new Set(a.resourceNames)];
      if (names.some((n) => !n.startsWith(`customers/${cid}/`))) throw new Error("Every adjustment must belong to the selected customer. Nothing was removed.");
      const groups = (["seasonality", "exclusion"] as const).map((kind) => ({ kind, names: names.filter((n) => n.includes(`/${EVENT[kind].path}/`)) })).filter((g) => g.names.length);
      const manager = (a.loginCustomerId ?? config.loginCustomerId)?.replace(/-/g, "");
      const planHash = await digest({ customerId: cid, currency: a.currency, manager: manager ?? null, testAccountOnly: a.testAccountOnly === true, remove: names });
      if (!a.confirm && !a.validateOnly)
        return result({ applied: false, planHash, customerId: cid, remove: names, nextAction: "Review these adjustments, then repeat with validateOnly:true or confirm:true and this planHash as expectedPlanHash." });
      if (a.confirm && !a.validateOnly && a.expectedPlanHash !== planHash)
        throw new Error("Preview these exact adjustments first and provide the matching expectedPlanHash.");
      let sent = false;
      const removed: string[] = [];
      try {
        const { api } = await googleSession(config, cid, a.currency, a.testAccountOnly === true, manager);
        for (const g of groups) {
          sent = true;
          const response = await api(`${EVENT[g.kind].path}:mutate`, { operations: g.names.map((remove) => ({ remove })), validateOnly: a.validateOnly === true });
          if (!a.validateOnly) removed.push(...(response.results ?? []).map((r: Row) => String(r.resourceName ?? "")).filter((n: string) => g.names.includes(n)));
        }
        if (a.validateOnly) return result({ applied: false, validatedByGoogle: true, planHash, customerId: cid, remove: names });
        return result({ applied: true, planHash, customerId: cid, removed });
      } catch (e) {
        const limited = e instanceof GoogleAdsHttpError ? googleRateLimited(e.status, e.errors, { planHash, customerId: cid }) : undefined;
        if (limited) return limited;
        return googleRefusal(e, sent, { planHash, customerId: cid, ...(removed.length ? { removed } : {}) });
      }
    },
  );
}

const BUDGET_NETWORKS = {
  PERFORMANCE_MAX: ["OWNED_AND_OPERATED", "SEARCH_PARTNER", "GOOGLE_DISPLAY"],
  SEARCH: ["OWNED_AND_OPERATED", "SEARCH_PARTNER", "GOOGLE_DISPLAY"],
  DEMAND_GEN: ["OWNED_AND_OPERATED", "GOOGLE_DISPLAY"],
} as const;
type LowNetwork = "SEARCH_PARTNER" | "GOOGLE_DISPLAY";

export function googleBudgetNetworkSetting(channelType: string, secondary: LowNetwork[], caps: Partial<Record<LowNetwork, number>> = {}) {
  const supported = BUDGET_NETWORKS[channelType as keyof typeof BUDGET_NETWORKS] as readonly string[] | undefined;
  if (!supported) throw new Error(`Google offers network priorities on Performance Max, Search and Demand Gen budgets only; this campaign is ${channelType}. Nothing was changed.`);
  const low = [...new Set(secondary)];
  const unsupported = low.filter((n) => !supported.includes(n));
  if (unsupported.length) throw new Error(`${channelType} campaigns do not serve on ${unsupported.join(", ")}: Google accepts ${supported.filter((n) => n !== "OWNED_AND_OPERATED").join(", ")} here. Nothing was changed.`);
  const capped = Object.entries(caps).filter(([, v]) => v !== undefined) as [LowNetwork, number][];
  if (capped.length && channelType === "DEMAND_GEN") throw new Error("Google does not cap networks on Demand Gen budgets: Display can move to the lower tier, without a cap. Nothing was changed.");
  const primaryCap = capped.find(([n]) => !low.includes(n));
  if (primaryCap) throw new Error(`Google caps only networks of the lower priority tier: add ${primaryCap[0]} to secondary, or drop its cap. Nothing was changed.`);
  const high = supported.filter((n) => !low.includes(n as LowNetwork));
  return {
    advertisingChannelType: channelType,
    channelPriorities: [
      { priorityTier: "TIER1", networkChannels: high },
      ...(low.length ? [{ priorityTier: "TIER2", networkChannels: low }] : []),
    ],
    ...(capped.length ? { budgetCaps: capped.map(([networkChannel, percent]) => ({ networkChannel, capPercentMillis: Math.round(percent * 1000) })) } : {}),
  };
}

function registerGoogleBudgetNetworkWrites(c: Collector, config: Record<string, string>) {
  const cap = z.number().min(0).max(100).optional();
  const shape = {
    customerId: z.string().regex(/^[\d-]+$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    campaignId: z.string().regex(/^\d{1,20}$/).describe("Campaign whose budget gets the priorities (numeric ID of this customer). The setting lives on the budget: a shared budget carries it for every campaign of the same type on it."),
    secondary: z.array(z.enum(["SEARCH_PARTNER", "GOOGLE_DISPLAY"])).max(2).optional().describe("Networks served only from what Google's own channels (Search, YouTube, Gmail, Discover, Maps) leave of the budget. An empty list puts every network on the same tier. Performance Max and Search accept SEARCH_PARTNER and GOOGLE_DISPLAY; Demand Gen accepts GOOGLE_DISPLAY."),
    caps: z.object({ SEARCH_PARTNER: cap, GOOGLE_DISPLAY: cap }).strict().optional().describe("Share of the whole budget a lower-priority network may spend at most, in percent (10 = 10%, 0 = never). Only for networks listed in secondary; Performance Max and Search only, Google refuses caps on Demand Gen."),
    reset: z.boolean().optional().describe("true removes this budget's priorities: the account's defaults apply again. Use instead of secondary and caps."),
    loginCustomerId: z.string().regex(/^[\d-]+$/).optional(),
    testAccountOnly: z.boolean().optional(),
    validateOnly: z.boolean().optional(),
    confirm: z.boolean().optional(),
    expectedPlanHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  };
  c.tool(
    "google_ads_set_budget_network_priorities",
    "Set which networks a campaign budget pays for first, as Google Ads' budget network priorities do (API v26.1). Google's own channels stay on the primary tier; networks listed in secondary (search partners, Display) are served only from what is left, and on Performance Max and Search each can be capped at a share of the budget, 0% to turn it off. Performance Max, Search and Demand Gen daily budgets only; not on custom-period budgets. Replaces this budget's priorities for the campaign's type; reset:true goes back to the account's defaults. Preview reads the campaign, its budget, the campaigns sharing it and the current priorities, and returns planHash; validateOnly asks Google; confirm requires the matching expectedPlanHash. Read them back with google_ads_run_gaql: SELECT campaign_budget.budget_network_settings.settings FROM campaign_budget.",
    shape,
    async (raw) => {
      const a = z.object(shape).strict().parse(raw);
      const cid = googleCid(a.customerId);
      if (a.reset && (a.secondary || a.caps)) throw new Error("Use reset alone, or secondary with optional caps, not both. Nothing was changed.");
      if (!a.reset && !a.secondary) throw new Error("Say which networks go on the lower tier with secondary (an empty list for none), or reset:true to go back to the account's defaults. Nothing was changed.");
      const manager = (a.loginCustomerId ?? config.loginCustomerId)?.replace(/-/g, "");
      let sent = false;
      let planHash: string | undefined;
      try {
        const { api } = await googleSession(config, cid, a.currency, a.testAccountOnly === true, manager);
        const read = await api("googleAds:search", { query: `SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign_budget.resource_name, campaign_budget.name, campaign_budget.period, campaign_budget.explicitly_shared, campaign_budget.budget_network_settings.settings, campaign_budget.budget_network_eligibility.eligible, campaign_budget.budget_network_eligibility.ineligible_reasons FROM campaign WHERE campaign.id = ${a.campaignId}` });
        const row = read.results?.[0];
        const budget = String(row?.campaignBudget?.resourceName ?? "");
        if (!row || !budget.startsWith(`customers/${cid}/campaignBudgets/`)) throw new Error(`Campaign ${a.campaignId} was not found in customer ${cid}, or has no budget. Nothing was changed.`);
        const channelType = String(row.campaign.advertisingChannelType);
        if (row.campaignBudget.period === "CUSTOM_PERIOD") throw new Error("Google does not accept network priorities on a custom-period budget. Nothing was changed.");
        const before: Row[] = row.campaignBudget.budgetNetworkSettings?.settings ?? [];
        const others = before.filter((s) => s.advertisingChannelType !== channelType);
        const setting = a.reset ? undefined : googleBudgetNetworkSetting(channelType, a.secondary ?? [], a.caps ?? {});
        const settings = setting ? [...others, setting] : others;
        let sharedWith: Row[] | undefined;
        if (row.campaignBudget.explicitlyShared) {
          const peers = await api("googleAds:search", { query: `SELECT campaign.id, campaign.name, campaign.advertising_channel_type FROM campaign WHERE campaign_budget.resource_name = '${budget}' AND campaign.status != 'REMOVED'` });
          sharedWith = (peers.results ?? []).map((r: Row) => ({ id: String(r.campaign?.id ?? ""), name: r.campaign?.name, type: r.campaign?.advertisingChannelType }));
        }
        const update: Row = { resourceName: budget, ...(settings.length ? { budgetNetworkSettings: { settings } } : {}) };
        const operation = { update, updateMask: "budget_network_settings.settings" };
        planHash = await digest({ customerId: cid, currency: a.currency, manager: manager ?? null, testAccountOnly: a.testAccountOnly === true, campaignId: a.campaignId, operation });
        const eligibility = row.campaignBudget.budgetNetworkEligibility;
        const plan = {
          customerId: cid, campaign: { id: a.campaignId, name: row.campaign.name, type: channelType },
          budget: { resourceName: budget, name: row.campaignBudget.name, shared: row.campaignBudget.explicitlyShared === true, ...(sharedWith ? { campaigns: sharedWith } : {}) },
          before: before.find((s) => s.advertisingChannelType === channelType) ?? "account defaults",
          after: setting ?? "account defaults",
          ...(eligibility ? { eligibility } : {}),
        };
        if (!a.confirm && !a.validateOnly)
          return result({ applied: false, planHash, ...plan, operation,
            nextAction: "Review these priorities, then repeat with validateOnly:true or confirm:true and this planHash as expectedPlanHash." });
        if (a.confirm && !a.validateOnly && a.expectedPlanHash !== planHash)
          throw new Error("The budget or the priorities changed since the preview, or none was made: preview again and provide its matching expectedPlanHash. Nothing was changed.");
        sent = true;
        await api("campaignBudgets:mutate", { operations: [operation], validateOnly: a.validateOnly === true });
        if (a.validateOnly) return result({ applied: false, validatedByGoogle: true, planHash, ...plan });
        let readback: Row | undefined;
        try {
          const back = await api("googleAds:search", { query: `SELECT campaign_budget.resource_name, campaign_budget.budget_network_settings.settings FROM campaign_budget WHERE campaign_budget.resource_name = '${budget}'` });
          readback = back.results?.[0]?.campaignBudget ?? {};
        } catch { readback = undefined; }
        return result({ applied: true, planHash, ...plan, ...(readback ? { readback } : { note: "Applied; the readback failed. Read the budget with google_ads_run_gaql before any retry." }) });
      } catch (e) {
        const limited = e instanceof GoogleAdsHttpError ? googleRateLimited(e.status, e.errors, { planHash, customerId: cid }) : undefined;
        if (limited) return limited;
        if (!sent && !(e instanceof GoogleAdsHttpError)) throw e;
        return googleRefusal(e, sent, { planHash, customerId: cid });
      }
    },
  );
}

type TargetKind = "cpa" | "roas";
const STRATEGY_TARGET: Record<string, { kind: TargetKind; path: string; field: string; optional: boolean; label: string }> = {
  TARGET_CPA: { kind: "cpa", path: "target_cpa.target_cpa_micros", field: "targetCpa", optional: false, label: "Target CPA" },
  MAXIMIZE_CONVERSIONS: { kind: "cpa", path: "maximize_conversions.target_cpa_micros", field: "maximizeConversions", optional: true, label: "Maximize conversions" },
  TARGET_ROAS: { kind: "roas", path: "target_roas.target_roas", field: "targetRoas", optional: false, label: "Target ROAS" },
  MAXIMIZE_CONVERSION_VALUE: { kind: "roas", path: "maximize_conversion_value.target_roas", field: "maximizeConversionValue", optional: true, label: "Maximize conversion value" },
};
const BIG_TARGET_CHANGE = 0.2;

export function googleTargetField(strategyType: string, wanted: TargetKind | "clear", level: "campaign" | "ad_group" | "portfolio") {
  const s = STRATEGY_TARGET[strategyType];
  if (!s) throw new Error(`This ${level === "ad_group" ? "ad group's campaign" : level} bids with ${strategyType}, which has no CPA or ROAS target. Changing the bid strategy is another change. Nothing was changed.`);
  if (wanted !== "clear" && wanted !== s.kind)
    throw new Error(`This ${level === "ad_group" ? "ad group's campaign" : level} bids with ${s.label}: it takes a ${s.kind === "cpa" ? "target CPA" : "target ROAS"}, not a ${wanted === "cpa" ? "target CPA" : "target ROAS"}. Writing the other target would switch the bid strategy, which this tool never does. Nothing was changed.`);
  if (level === "ad_group") return { kind: s.kind, path: s.kind === "cpa" ? "target_cpa_micros" : "target_roas", field: undefined, label: s.label };
  if (wanted === "clear" && !s.optional) throw new Error(`${s.label} needs a target; set a new value instead, or change the bid strategy in Google Ads. Nothing was changed.`);
  return { kind: s.kind, path: s.path, field: s.field, label: s.label };
}

function registerGoogleBiddingTargetWrites(c: Collector, config: Record<string, string>) {
  const shape = {
    customerId: z.string().regex(/^[\d-]+$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    campaignId: z.string().regex(/^\d{1,20}$/).optional().describe("Campaign whose own target changes. Use exactly one of campaignId, adGroupId, biddingStrategyId."),
    adGroupId: z.string().regex(/^\d{1,20}$/).optional().describe("Ad group whose target override changes (Search, Display, Demand Gen; Performance Max has no ad groups)."),
    biddingStrategyId: z.string().regex(/^\d{1,20}$/).optional().describe("Portfolio bid strategy of this customer: the target changes for every campaign using it, listed in the preview."),
    targetCpa: z.number().positive().optional().describe("New target CPA in the account currency, e.g. 25.5. For Target CPA and Maximize conversions."),
    targetRoasPercent: z.number().positive().max(100000).optional().describe("New target ROAS in percent, as Google Ads shows it: 350 means 3.50 of conversion value per unit spent. For Target ROAS and Maximize conversion value."),
    clearTarget: z.boolean().optional().describe("true removes the optional target of Maximize conversions or Maximize conversion value, or an ad group's override. Use instead of a value."),
    loginCustomerId: z.string().regex(/^[\d-]+$/).optional(),
    testAccountOnly: z.boolean().optional(),
    validateOnly: z.boolean().optional(),
    confirm: z.boolean().optional(),
    expectedPlanHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  };
  c.tool(
    "google_ads_update_bidding_target",
    "Change the target CPA or target ROAS Smart Bidding aims for, on a campaign, an ad group override or a portfolio bid strategy, as editing the target in Google Ads does. The target goes in the field of the strategy already in place (Target CPA, Maximize conversions, Target ROAS, Maximize conversion value); the tool never switches the bid strategy and refuses a target that does not fit it. targetCpa is in the account currency, targetRoasPercent in percent (350 = 350%); clearTarget removes an optional target or an ad group override. A campaign on a portfolio strategy is changed through biddingStrategyId. Preview reads the current target, the strategy and the campaigns concerned, shows the change in percent and flags changes above 20%, which Smart Bidding needs time to absorb; it returns planHash. validateOnly asks Google; confirm requires the matching expectedPlanHash, then reads the target back.",
    shape,
    async (raw) => {
      const a = z.object(shape).strict().parse(raw);
      const cid = googleCid(a.customerId);
      const where = [a.campaignId && "campaign", a.adGroupId && "ad_group", a.biddingStrategyId && "portfolio"].filter(Boolean) as ("campaign" | "ad_group" | "portfolio")[];
      if (where.length !== 1) throw new Error("Give exactly one of campaignId, adGroupId or biddingStrategyId. Nothing was changed.");
      const values = [a.targetCpa !== undefined, a.targetRoasPercent !== undefined, a.clearTarget === true].filter(Boolean).length;
      if (values !== 1) throw new Error("Give exactly one of targetCpa, targetRoasPercent or clearTarget:true. Nothing was changed.");
      const level = where[0];
      const wanted: TargetKind | "clear" = a.clearTarget ? "clear" : a.targetCpa !== undefined ? "cpa" : "roas";
      const manager = (a.loginCustomerId ?? config.loginCustomerId)?.replace(/-/g, "");
      let sent = false;
      let planHash: string | undefined;
      try {
        const { api } = await googleSession(config, cid, a.currency, a.testAccountOnly === true, manager);
        const first = async (query: string) => (await api("googleAds:search", { query })).results?.[0];
        let resourceName: string, strategyType: string, subject: Row, current: Row, campaigns: Row[] | undefined;
        if (level === "campaign") {
          const row = await first(`SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.bidding_strategy_type, campaign.bidding_strategy, campaign.target_cpa.target_cpa_micros, campaign.maximize_conversions.target_cpa_micros, campaign.target_roas.target_roas, campaign.maximize_conversion_value.target_roas FROM campaign WHERE campaign.id = ${a.campaignId}`);
          if (!row) throw new Error(`Campaign ${a.campaignId} was not found in customer ${cid}. Nothing was changed.`);
          if (row.campaign.biddingStrategy) {
            const id = String(row.campaign.biddingStrategy).split("/").pop();
            throw new Error(`Campaign ${a.campaignId} bids through the portfolio strategy ${id}: its target is the portfolio's, shared by every campaign using it. Pass biddingStrategyId:"${id}" to change it there. Nothing was changed.`);
          }
          resourceName = row.campaign.resourceName ?? `customers/${cid}/campaigns/${a.campaignId}`;
          strategyType = String(row.campaign.biddingStrategyType);
          subject = { level, id: a.campaignId, name: row.campaign.name, type: row.campaign.advertisingChannelType, strategy: strategyType };
          current = row.campaign;
        } else if (level === "ad_group") {
          const row = await first(`SELECT ad_group.id, ad_group.name, ad_group.target_cpa_micros, ad_group.target_roas, campaign.id, campaign.name, campaign.bidding_strategy_type FROM ad_group WHERE ad_group.id = ${a.adGroupId}`);
          if (!row) throw new Error(`Ad group ${a.adGroupId} was not found in customer ${cid}. Nothing was changed.`);
          resourceName = row.adGroup.resourceName ?? `customers/${cid}/adGroups/${a.adGroupId}`;
          strategyType = String(row.campaign.biddingStrategyType);
          subject = { level, id: a.adGroupId, name: row.adGroup.name, campaign: { id: String(row.campaign.id), name: row.campaign.name }, strategy: strategyType };
          current = row.adGroup;
        } else {
          const row = await first(`SELECT bidding_strategy.id, bidding_strategy.name, bidding_strategy.type, bidding_strategy.currency_code, bidding_strategy.campaign_count, bidding_strategy.target_cpa.target_cpa_micros, bidding_strategy.maximize_conversions.target_cpa_micros, bidding_strategy.target_roas.target_roas, bidding_strategy.maximize_conversion_value.target_roas FROM bidding_strategy WHERE bidding_strategy.id = ${a.biddingStrategyId}`);
          if (!row) throw new Error(`Portfolio strategy ${a.biddingStrategyId} was not found in customer ${cid}. A strategy owned by a manager account is changed in that manager account. Nothing was changed.`);
          if (row.biddingStrategy.currencyCode && row.biddingStrategy.currencyCode !== a.currency && wanted === "cpa")
            throw new Error(`This portfolio strategy bids in ${row.biddingStrategy.currencyCode}, not ${a.currency}. Nothing was changed.`);
          resourceName = row.biddingStrategy.resourceName ?? `customers/${cid}/biddingStrategies/${a.biddingStrategyId}`;
          strategyType = String(row.biddingStrategy.type);
          const users = await api("googleAds:search", { query: `SELECT campaign.id, campaign.name, campaign.status FROM campaign WHERE campaign.bidding_strategy = '${resourceName}' AND campaign.status != 'REMOVED'` });
          campaigns = (users.results ?? []).map((r: Row) => ({ id: String(r.campaign?.id ?? ""), name: r.campaign?.name, status: r.campaign?.status }));
          subject = { level, id: a.biddingStrategyId, name: row.biddingStrategy.name, strategy: strategyType, campaigns };
          current = row.biddingStrategy;
        }
        const target = googleTargetField(strategyType, wanted, level);
        const leaf = target.path.split(".").pop()!;
        const before = Number(level === "ad_group" ? current[target.kind === "cpa" ? "targetCpaMicros" : "targetRoas"] ?? 0 : current[target.field!]?.[target.kind === "cpa" ? "targetCpaMicros" : "targetRoas"] ?? 0);
        const next = wanted === "clear" ? 0 : target.kind === "cpa" ? Math.round(a.targetCpa! * 1e6) : Math.round(a.targetRoasPercent! * 100) / 10000;
        const show = (v: number) => (!v ? "none" : target.kind === "cpa" ? `${(v / 1e6).toFixed(2)} ${a.currency}` : `${Math.round(v * 10000) / 100}%`);
        const value = target.kind === "cpa" ? String(next) : next;
        const camel = leaf.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
        const update: Row = { resourceName, ...(wanted === "clear" ? {} : level === "ad_group" ? { [camel]: value } : { [target.field!]: { [camel]: value } }) };
        const operation = { update, updateMask: target.path };
        const service = level === "campaign" ? "campaigns" : level === "ad_group" ? "adGroups" : "biddingStrategies";
        const change = before && next ? Math.round(((next - before) / before) * 1000) / 10 : undefined;
        planHash = await digest({ customerId: cid, currency: a.currency, manager: manager ?? null, testAccountOnly: a.testAccountOnly === true, service, operation, before });
        const plan = {
          customerId: cid, ...subject, target: target.kind === "cpa" ? "target CPA" : "target ROAS",
          before: show(before), after: show(next), ...(change !== undefined ? { changePercent: change } : {}),
          ...(change !== undefined && Math.abs(change) > BIG_TARGET_CHANGE * 100 ? { warning: `A ${Math.abs(change)}% change of the target: Smart Bidding needs time to adjust and Google advises gradual changes. Several smaller steps a few days apart are safer.` } : {}),
          ...(campaigns ? { note: `This portfolio target applies to the ${campaigns.length} campaign(s) listed.` } : {}),
        };
        if (!a.confirm && !a.validateOnly)
          return result({ applied: false, planHash, ...plan, operation, nextAction: "Review this target, then repeat with validateOnly:true or confirm:true and this planHash as expectedPlanHash." });
        if (a.confirm && !a.validateOnly && a.expectedPlanHash !== planHash)
          throw new Error("The target changed since the preview, or none was made: preview again and provide its matching expectedPlanHash. Nothing was changed.");
        sent = true;
        await api(`${service}:mutate`, { operations: [operation], validateOnly: a.validateOnly === true });
        if (a.validateOnly) return result({ applied: false, validatedByGoogle: true, planHash, ...plan });
        const table = level === "campaign" ? "campaign" : level === "ad_group" ? "ad_group" : "bidding_strategy";
        let readback: Row | undefined;
        try { readback = await first(`SELECT ${table}.resource_name, ${table}.${target.path} FROM ${table} WHERE ${table}.resource_name = '${resourceName}'`); } catch { readback = undefined; }
        return result({ applied: true, planHash, ...plan, ...(readback ? { readback } : { note: "Applied; the readback failed. Read the target with google_ads_run_gaql before any retry." }) });
      } catch (e) {
        const limited = e instanceof GoogleAdsHttpError ? googleRateLimited(e.status, e.errors, { planHash, customerId: cid }) : undefined;
        if (limited) return limited;
        if (!sent && !(e instanceof GoogleAdsHttpError)) throw e;
        return googleRefusal(e, sent, { planHash, customerId: cid });
      }
    },
  );
}

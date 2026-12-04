import { toDigests } from "../../audience-members";
import { Buffer } from "node:buffer";
import { validateSnapSettings, validateSnapSquad, validateSnapCreative, SNAP_CREATIVE_CTAS, verifiedSnapWrite } from "./validation";
import { registerSnapFrozenUploads } from "./frozen-upload";
import { ACCOUNT_BREAKDOWN, additive, foldCampaignBreakdown, needsCampaignBreakdown } from "./account-stats";
import { z } from "zod";
import { snapCreativeAssets } from "./gallery";
import type { ToolShape } from "../../registry";
import { renamePreview } from "../../rename";
import { SnapClient, SnapRateLimited, SnapValidationRejection, rows, plural, snapRateLimitedResult, trackSnapCall, type Row, type SnapConfig } from "./client";
type Collector = {
  tool: (
    name: string,
    description: string,
    shape: ToolShape,
    handler: (a: Row) => Promise<unknown>,
  ) => void;
};
const id = z.string().guid().describe("Native Snapchat entity UUID.");
const account = {
  adAccountId: id.describe(
    "Selected Snapchat ad account UUID; never an organization ID.",
  ),
};
const page = {
  limit: z.number().int().min(1).max(1000).default(100),
  cursor: z.string().max(2000).optional(),
};
const out = (data: unknown, isError = false) => ({
  ...(isError ? { isError: true } : {}),
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});
const confirm = z
  .boolean()
  .default(false)
  .describe("Only true applies the previewed change.");
const native = z
  .record(z.string(), z.unknown())
  .describe(
    "Native Snap fields; budgets are integer micro currency units (1 currency unit = 1,000,000). Call snapchat_get_write_schema first.",
  );
const kinds = [
  "campaign",
  "adsquad",
  "ad",
  "creative",
  "media",
  "segment",
  "creative_element",
  "interaction_zone",
  "lead_generation_form",
] as const;
type Kind = (typeof kinds)[number];
const spec: Record<
  Kind,
  { parent: string; fields: string[]; required: string[] }
> = {
  campaign: {
    parent: "ad_account_id",
    fields: [
      "name",
      "start_time",
      "end_time",
      "daily_budget_micro",
      "lifetime_spend_cap_micro",
      "objective",
      "objective_v2_properties",
      "buy_model",
      "measurement_spec",
      "regulations",
      "pacing_level",
      "shared_properties",
      "mobile_app_properties",
      "product_properties",
      "reserved_type",
    ],
    required: ["name", "start_time"],
  },
  adsquad: {
    parent: "campaign_id",
    fields: [
      "name",
      "type",
      "start_time",
      "end_time",
      "targeting",
      "placement_v2",
      "billing_event",
      "optimization_goal",
      "bid_strategy",
      "bid_micro",
      "daily_budget_micro",
      "lifetime_budget_micro",
      "delivery_constraint",
      "event_sources",
      "pixel_id",
      "pacing_type",
      "conversion_window",
      "skadnetwork_properties",
      "product_properties",
      "campaign_budget_optimization_properties",
      "brand_safety_config",
      "forced_view_setting",
      "cap_and_exclusion_config",
      "ad_scheduling_config",
      "child_ad_type",
      "story_ad_creative_type",
    ],
    required: [
      "name",
      "type",
      "start_time",
      "targeting",
      "placement_v2",
      "billing_event",
      "optimization_goal",
    ],
  },
  ad: {
    parent: "ad_squad_id",
    fields: ["name", "type", "creative_id"],
    required: ["name", "type", "creative_id"],
  },
  creative: {
    parent: "ad_account_id",
    fields: [
      "name",
      "type",
      "top_snap_media_id",
      "headline",
      "brand_name",
      "call_to_action",
      "web_view_properties",
      "app_install_properties",
      "deep_link_properties",
      "profile_properties",
      "shareable",
      "ad_to_place_properties",
      "ad_to_lens_properties",
      "ad_to_call_properties",
      "ad_to_message_properties",
      "preview_properties",
      "preview_creative_id",
      "composite_properties",
      "collection_properties",
      "lead_generation_form_id",
      "render_type",
      "dynamic_render_properties",
      "top_snap_crop_position",
      "forced_view_eligibility",
      "ad_product",
      "chat_properties",
    ],
    required: ["name", "type"],
  },
  media: {
    parent: "ad_account_id",
    fields: ["name", "type", "ai_content_source"],
    required: ["name", "type"],
  },
  creative_element: {
    parent: "ad_account_id",
    fields: [
      "name",
      "type",
      "interaction_type",
      "description",
      "title",
      "button_properties",
      "web_view_properties",
      "app_install_properties",
      "deep_link_properties",
    ],
    required: ["name", "type", "interaction_type", "button_properties"],
  },
  interaction_zone: {
    parent: "ad_account_id",
    fields: ["name", "headline", "creative_element_ids"],
    required: ["name", "headline", "creative_element_ids"],
  },
  lead_generation_form: {
    parent: "ad_account_id",
    fields: [
      "name",
      "title",
      "description",
      "privacy_policy_url",
      "form_fields",
      "legal_disclosures",
      "strategy_type",
      "default_end_page",
      "banner_media_id",
      "logic_type",
    ],
    required: [
      "name",
      "title",
      "description",
      "form_fields",
      "default_end_page",
    ],
  },
  segment: {
    parent: "ad_account_id",
    fields: [
      "name",
      "description",
      "source_type",
      "retention_in_days",
      "creation_spec",
      "prefill",
      "pixel_id",
      "pixel_spec_object",
      "mobile_metadata",
      "engagement_specs",
      "source_subtype",
    ],
    required: ["name", "source_type"],
  },
};
function safe(value: unknown, depth = 0): void {
  if (depth > 20) throw new Error("Specification is too deeply nested.");
  if (value && typeof value === "object")
    for (const [key, v] of Object.entries(value)) {
      if (
        /^(access_token|refresh_token|client_secret|authorization|__proto__|constructor|prototype)$/i.test(
          key,
        )
      )
        throw new Error("Forbidden specification field.");
      safe(v, depth + 1);
    }
}
function payload(kind: Kind, value: Row, create: boolean): Row {
  safe(value);
  for (const key of Object.keys(value))
    if (!spec[kind].fields.includes(key))
      throw new Error(
        `Unsupported ${kind} field: ${key}. Use snapchat_get_write_schema.`,
      );
  if (create)
    for (const key of spec[kind].required)
      if (value[key] === undefined || value[key] === "")
        throw new Error(`Missing ${kind} field: ${key}`);
  for (const [key, val] of Object.entries(value))
    if (
      key.endsWith("_micro") &&
      (typeof val !== "number" || !Number.isSafeInteger(val) || val < 0)
    )
      throw new Error(
        `${key} must be a nonnegative integer in micro currency.`,
      );
  validateSnapSettings(kind, value);
  if (kind === "creative") validateSnapCreative(value, create);
  return { ...value };
}
function register(
  c: Collector,
  name: string,
  description: string,
  shape: ToolShape,
  fn: (a: Row) => Promise<unknown>,
) {
  c.tool(name, description, shape, async (a) => {
    try {
      return out(await trackSnapCall(() => fn(z.object(shape).strict().parse(a))));
    } catch (e) {
      if (e instanceof SnapRateLimited && !e.afterWrite) return snapRateLimitedResult(e);
      return out({ error: e instanceof Error ? e.message : String(e), ...(e instanceof SnapValidationRejection ? { applied: false, outcome: "rejected" } : {}) }, true);
    }
  });
}
export function registerSnapTools(c: Collector, config: SnapConfig) {
  const api = new SnapClient(config);
  registerAdvancedReads(c, api);
  register(c, "snapchat_get_media_status", "Read this account-owned media and its native processing state. Only ready:true permits creative creation; an accepted upload alone is insufficient.", { ...account, mediaId: id }, async a => {
    const media = await api.entity("media", a.mediaId, a.adAccountId);
    return { mediaId: media.id, status: media.media_status, ready: media.media_status === "READY", failed: ["FAILED", "ERROR", "REJECTED"].includes(media.media_status), media };
  });
  register(
    c,
    "snapchat_health_check",
    "Read the selected Snapchat account, permissions-visible metadata and test flag. Test accounts cannot serve ads.",
    account,
    (a) => api.entity("adaccount", a.adAccountId, a.adAccountId),
  );
  for (const kind of kinds)
    register(
      c,
      `snapchat_get_${plural(kind)}`,
      `List Snapchat ${plural(kind)} in the selected account, retaining full native configuration and pagination. An ad squad is an ad group/ad set.`,
      { ...account, ...page },
      (a) =>
        api.request(
          `/adaccounts/${a.adAccountId}/${plural(kind)}?` +
            new URLSearchParams({
              limit: String(a.limit),
              ...(a.cursor ? { cursor: a.cursor } : {}),
            }),
        ),
    );
  register(
    c,
    "snapchat_list_ad_creatives",
    "Resolve ad-linked Snapchat images/videos, Story children and Collection tiles with business names, native IDs and fresh media URLs. Incomplete formats/media are reported. No performance is inferred.",
    {
      ...account,
      adIds: z.array(id).min(1).max(60).optional(),
      limit: z.number().int().min(1).max(60).default(24),
    },
    async (a) => {
      const inventory = a.adIds
        ? null
        : await api.request(
            `/adaccounts/${a.adAccountId}/ads?limit=${a.limit}`,
          );
      const ads = a.adIds
        ? await Promise.all(
            a.adIds.map((v: string) => api.entity("ad", v, a.adAccountId)),
          )
        : rows(inventory!, "ads", "ad");
      const { assets, warnings } = await snapCreativeAssets(
        api,
        a.adAccountId,
        ads,
      );
      return {
        assets,
        warnings,
        truncated: Boolean(inventory?.paging?.next_link),
        paging: inventory?.paging,
      };
    },
  );
  register(
    c,
    "snapchat_get_targeting",
    "Read configured ad squad targeting, audiences, exclusions, demographics, geo and placements. Missing fields are unknown, not proof of broad targeting. Performance breakdowns describe delivery, not configured targeting.",
    { ...account, adsquadId: id },
    async (a) => ({
      adsquad: await api.entity("adsquad", a.adsquadId, a.adAccountId),
      interpretation:
        "Only fields returned by Snap are known. Targeting configuration is not actual reached audience.",
    }),
  );
  register(
    c,
    "snapchat_get_entity",
    "Read a campaign, ad squad, ad, creative, media or segment with verified account ownership.",
    {
      ...account,
      kind: z.enum(kinds),
      entityId: z.union([id, z.string().regex(/^\d+$/)]),
    },
    (a) => api.entity(a.kind, a.entityId, a.adAccountId),
  );
  register(
    c,
    "snapchat_get_write_schema",
    "Discover implemented Snapchat creation/edit fields, required fields and preview rules. These are connector-supported fields, not an exhaustive Snap API schema.",
    { kind: z.enum(kinds) },
    async (a) => ({
      kind: a.kind,
      ...spec[a.kind as Kind],
      status:
        "Campaigns, ad squads and ads are created PAUSED. Use update_status to activate explicitly.",
      budgetUnit: "micro currency",
      ...(a.kind === "interaction_zone" ? { headline: "A native Web View CTA code such as MORE or SHOP_NOW, not free text.", headlineValues: SNAP_CREATIVE_CTAS.WEB_VIEW } : {}),
      ...(a.kind === "creative" ? { publicProfile: "profile_properties.profile_id is required for every new creative, PREVIEW included; use a profile authorized for this account.", callToActions: SNAP_CREATIVE_CTAS } : {}),
      documentation: "https://developers.snap.com/marketing-api/Ads-API/",
    }),
  );
  register(
    c,
    "snapchat_get_insights",
    "Read native Snapchat stats with explicit time interval (end exclusive), granularity and optional entity breakdown. Spend and monetary conversion values are micro currency. Empty test-account results are not live performance evidence.",
    {
      ...account,
      level: z
        .enum(["adaccounts", "campaigns", "adsquads", "ads"])
        .default("adaccounts"),
      entityId: id.optional(),
      startTime: z.string().datetime({ offset: true }),
      endTime: z.string().datetime({ offset: true }),
      granularity: z.enum(["TOTAL", "DAY", "HOUR"]).default("TOTAL"),
      fields: z
        .array(z.string().regex(/^[a-z][a-z0-9_]*$/))
        .min(1)
        .max(100)
        .default(["spend"]),
      breakdown: z.enum(["campaign", "adsquad", "ad"]).optional(),
      reportDimension: z
        .enum([
          "age",
          "gender",
          "country",
          "region",
          "dma",
          "device_os",
          "interest",
        ])
        .optional(),
    },
    async (a) => {
      if (Date.parse(a.startTime) >= Date.parse(a.endTime))
        throw new Error("endTime must be after startTime (exclusive).");
      const entity = a.level === "adaccounts" ? a.adAccountId : a.entityId;
      if (!entity)
        throw new Error("entityId required for this reporting level.");
      if (a.level !== "adaccounts")
        await api.entity(a.level.slice(0, -1), entity, a.adAccountId);
      const byCampaign = needsCampaignBreakdown(a.level, a.breakdown, a.fields);
      const breakdown = byCampaign ? ACCOUNT_BREAKDOWN : a.breakdown;
      const q = new URLSearchParams({
        start_time: a.startTime,
        end_time: a.endTime,
        granularity: a.granularity,
        fields: a.fields.join(","),
        ...(breakdown ? { breakdown } : {}),
        ...(a.reportDimension
          ? {
              report_dimension:
                ({ device_os: "os", interest: "lifestyle_category" } as Row)[
                  a.reportDimension
                ] ?? a.reportDimension,
            }
          : {}),
      });
      const data = await api.request(`/${a.level}/${entity}/stats?${q}`);
      if (!byCampaign)
        return { units: { spend: "micro currency" }, interval: "end exclusive", data };
      const notAdditive = (a.fields as string[]).filter((f: string) => !additive(f));
      return {
        units: { spend: "micro currency" },
        interval: "end exclusive",
        data: foldCampaignBreakdown(data, a.fields, a.granularity),
        accountStats: {
          readBy: ACCOUNT_BREAKDOWN,
          note: "Snapchat gives an ad account's own stats as spend only; these account figures are its campaigns' figures added up.",
          ...(notAdditive.length ? { notAvailable: notAdditive, notAvailableReason: "These figures cannot be added across campaigns: read them with breakdown campaign, or at campaign level." } : {}),
        },
      };
    },
  );
}
export function registerSnapWrites(c: Collector, config: SnapConfig) {
  const api = new SnapClient(config);
  registerSnapFrozenUploads(c, config);
  registerAdvancedWrites(c, api);
  for (const kind of kinds) {
    register(
      c,
      `snapchat_create_${kind}`,
      `Create a Snapchat ${kind === "segment" ? "audience segment: a customer list audience (source_type FIRST_PARTY, then add members with snapchat_update_audience_users), or a pixel, mobile app or engagement audience" : kind}. ${["campaign", "adsquad", "ad"].includes(kind) ? "Always PAUSED. " : ""}Local preview by default; confirm true writes after verifying parent/account ownership.`,
      {
        ...account,
        ...(["adsquad", "ad"].includes(kind) ? { parentId: id } : {}),
        spec: native,
        confirm,
      },
      async (a) => {
        const item = payload(kind, a.spec, true);
        const parentKind =
          kind === "adsquad"
            ? "campaign"
            : kind === "ad"
              ? "adsquad"
              : "adaccount";
        const parent = a.parentId ?? a.adAccountId;
        if (item[spec[kind].parent] && item[spec[kind].parent] !== parent)
          throw new Error("Parent cannot override selected account.");
        item[spec[kind].parent] = parent;
        if (["campaign", "adsquad", "ad"].includes(kind))
          item.status = "PAUSED";
        const path = `/${parentKind === "adaccount" ? "adaccounts" : parentKind + "s"}/${parent}/${plural(kind)}`;
        if (!a.confirm)
          return {
            preview: true,
            method: "POST",
            path,
            payload: { [plural(kind)]: [item] },
            providerValidated: false,
          };
        const owner = await api.entity(parentKind, parent, a.adAccountId);
        if (kind === "adsquad") validateSnapSquad(item, owner);
        await validateReferences(api, kind, item, a.adAccountId);
        if (kind === "ad")
          await api.entity("creative", String(item.creative_id), a.adAccountId);
        if (kind === "creative" && item.top_snap_media_id)
          await api.entity(
            "media",
            String(item.top_snap_media_id),
            a.adAccountId,
          );
        const result = await api.request(path, "POST", { [plural(kind)]: [item] });
        return verifiedSnapWrite(api, kind, a.adAccountId, item, result);
      },
    );
    if (
      [
        "media",
        "segment",
        "creative_element",
        "interaction_zone",
        "lead_generation_form",
      ].includes(kind)
    )
      continue;
    register(
      c,
      `snapchat_update_${kind}`,
      `Update Snapchat ${kind} configuration, including name${kind === "adsquad" ? ", targeting, schedule and budget" : ""}. Preview by default; ownership checked before applying.`,
      { ...account, entityId: id, spec: native, confirm },
      async (a) => {
        const item = payload(kind, a.spec, false);
        if (!Object.keys(item).length)
          throw new Error("At least one edit is required.");
        if (!a.confirm)
          return {
            preview: true,
            entityId: a.entityId,
            changes: item,
            method: "PATCH",
            providerValidated: false,
          };
        const existing = await api.entity(kind, a.entityId, a.adAccountId);
        const merged = { ...existing, ...item };
        for (const field of ["daily_budget_micro", "lifetime_budget_micro", "lifetime_spend_cap_micro"])
          if (!(field in item) && (merged[field] == null || merged[field] === 0)) delete merged[field];
        if (kind === "adsquad") {
          const campaign = await api.entity("campaign", existing.campaign_id, a.adAccountId);
          if (campaign.pacing_level === "CAMPAIGN") {
            delete merged.daily_budget_micro;
            delete merged.lifetime_budget_micro;
            Object.assign(merged, item);
          }
          validateSnapSquad(merged, campaign);
        }
        validateSnapSettings(kind, merged);
        if (kind === 'creative') validateSnapCreative(merged, false);
        await validateReferences(api, kind, item, a.adAccountId);
        if (item.creative_id)
          await api.entity("creative", String(item.creative_id), a.adAccountId);
        if (item.top_snap_media_id)
          await api.entity(
            "media",
            String(item.top_snap_media_id),
            a.adAccountId,
          );
        return patchEntity(api, kind, existing, a.adAccountId, item);
      },
    );
  }
  const snapName = z
    .string()
    .trim()
    .min(1)
    .max(375)
    .describe("New name, up to 375 characters. This is the only thing the call changes.");
  for (const [kind, param, label] of [
    ["campaign", "campaignId", "campaign"],
    ["adsquad", "adSquadId", "ad squad"],
    ["ad", "adId", "ad"],
  ] as const)
    register(
      c,
      `snapchat_rename_${kind}`,
      `Rename one Snapchat ${label}. The name is the only thing that changes. Preview by default; ownership checked before applying.`,
      { ...account, [param]: id, name: snapName, confirm },
      async (a) => {
        if (!a.confirm)
          return renamePreview(`snapchat_rename_${kind}`, a[param], a.name);
        const existing = await api.entity(kind, a[param], a.adAccountId);
        return patchEntity(api, kind, existing, a.adAccountId, { name: a.name });
      },
    );
  register(
    c,
    "snapchat_rename_ad_account",
    "Rename the selected Snapchat ad account. Snap only accepts a full account update, so the account is read and written back unchanged except for its name. Preview by default.",
    { ...account, name: snapName, confirm },
    async (a) => {
      if (!a.confirm)
        return renamePreview("snapchat_rename_ad_account", a.adAccountId, a.name);
      const existing = await api.entity("adaccount", a.adAccountId, a.adAccountId);
      if (!existing.organization_id)
        throw new Error("Snap did not return the ad account's organization. Nothing was changed.");
      const { created_at: _created, updated_at: _updated, ...current } = existing;
      const result = await api.request(
        `/organizations/${existing.organization_id}/adaccounts`,
        "PUT",
        { adaccounts: [{ ...current, name: a.name }] },
      );
      return verifiedSnapWrite(api, "adaccount", a.adAccountId, { name: a.name }, result, a.adAccountId);
    },
  );
  register(
    c,
    "snapchat_update_status",
    "Pause or activate a campaign, ad squad or ad. Preview by default; activating production entities can spend budget.",
    {
      ...account,
      kind: z
        .enum(["campaign", "adsquad", "ad"])
        .describe("Entity type to update."),
      entityId: id,
      status: z
        .enum(["PAUSED", "ACTIVE"])
        .describe("Explicit requested delivery status."),
      confirm,
    },
    async (a) => {
      if (!a.confirm)
        return {
          preview: true,
          entityId: a.entityId,
          changes: { status: a.status },
          method: "PATCH",
          providerValidated: false,
        };
      const existing = await api.entity(a.kind, a.entityId, a.adAccountId);
      return patchEntity(api, a.kind, existing, a.adAccountId, {
        status: a.status,
      });
    },
  );
  for (const [kind, param, label, contents] of [
    ["campaign", "campaignId", "campaign", " and its ad squads and ads"],
    ["adsquad", "adSquadId", "ad squad", " and its ads"],
    ["ad", "adId", "ad", ""],
  ] as const)
    register(
      c,
      `snapchat_delete_${kind}`,
      `Delete one Snapchat ${label} of the selected ad account${contents}. Snap cannot restore it; pausing (snapchat_update_status PAUSED) is the reversible choice. Ownership is read first. Preview by default; apply only after the person explicitly asked for this deletion. Never part of a Launcher flow.`,
      { ...account, [param]: id, confirm },
      async (a) => {
        const existing = await api.entity(kind, a[param], a.adAccountId);
        const summary = { id: existing.id, name: existing.name ?? null, status: existing.status ?? null };
        if (!a.confirm)
          return { preview: true, method: "DELETE", deletes: summary, permanent: true, providerValidated: false, message: "Preview only. Ask the person to confirm this exact deletion, then repeat with confirm:true." };
        const result = await api.request(`/${plural(kind)}/${a[param]}`, "DELETE");
        let confirmed = false;
        try { const after = await api.entity(kind, a[param], a.adAccountId); confirmed = after.status === "DELETED"; }
        catch (error) { confirmed = /404|not found|can ?not be found|E3003|missing/i.test(String(error)); }
        return { applied: true, deleted: summary, result, verification: { confirmed, source: "Snap read after DELETE" } };
      },
    );
  register(
    c,
    "snapchat_upload_media",
    "Upload base64 image/video bytes to a previously created media object. Maximum 5 MB per image or 10 MiB per direct video, decoded. Use frozen uploads for larger videos. No external URL fetching. Preview does not send bytes; confirm true uploads after ownership verification.",
    {
      ...account,
      mediaId: id,
      fileName: z
        .string()
        .regex(/^[a-zA-Z0-9_.-]+$/)
        .describe("Filename including extension."),
      mimeType: z
        .enum(["image/png", "image/jpeg", "video/mp4", "video/quicktime"])
        .describe("MIME type of the uploaded bytes."),
      base64: z
        .string()
        .max(14_000_000)
        .describe("Base64 file content, without a data URL prefix."),
      confirm,
    },
    async (a) => {
      const binary = atob(a.base64);
      if (binary.length > (a.mimeType.startsWith("image/") ? 5_000_000 : 10 * 1024 * 1024) || binary.length === 0)
        throw new Error("Media must be nonempty, at most 5 MB for an image or 10 MiB for a direct video upload.");
      if (!a.confirm)
        return {
          preview: true,
          mediaId: a.mediaId,
          fileName: a.fileName,
          mimeType: a.mimeType,
          bytes: binary.length,
          providerValidated: false,
        };
      await api.entity("media", a.mediaId, a.adAccountId);
      const form = new FormData();
      form.append(
        "file",
        new Blob([Buffer.from(binary, "latin1")], {
          type: a.mimeType,
        }),
        a.fileName,
      );
      const result = await api.request(`/media/${a.mediaId}/upload`, "POST", form);
      return { ...result, mediaId: a.mediaId };
    },
  );
}

async function patchEntity(
  api: SnapClient,
  kind: string,
  existing: Row,
  accountId: string,
  changes: Row,
) {
  const parent =
    kind === "adsquad"
      ? `campaigns/${existing.campaign_id}`
      : kind === "ad"
        ? `adsquads/${existing.ad_squad_id}`
        : `adaccounts/${accountId}`;
  const patch = Object.entries(changes).map(([key, value]) => ({
    op: Object.hasOwn(existing, key) ? "replace" : "add",
    path: "/" + key,
    value,
  }));
  const result = await api.request(
    `/${parent}/${plural(kind)}/${existing.id}`,
    "PATCH",
    patch,
  );
  return verifiedSnapWrite(api, kind, accountId, changes, result, existing.id);
}

const segmentId = z
  .union([id, z.string().regex(/^\d+$/)])
  .describe("Native audience segment ID (UUID or numeric string).");
const CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 32 * CHUNK_BYTES;
async function validateReferences(
  api: SnapClient,
  kind: Kind,
  item: Row,
  accountId: string,
) {
  const refs: Array<[string, unknown]> = [];
  if (kind === "segment" && item.creation_spec?.seed_segment_id)
    refs.push(["segment", item.creation_spec.seed_segment_id]);
  if (kind === "segment")
    for (const source of item.engagement_specs ?? []) {
      const entity = (
        {
          AD_ACCOUNT: "adaccount",
          CAMPAIGN: "campaign",
          AD_SQUAD: "adsquad",
        } as Row
      )[source.source_type];
      if (!entity) throw new Error("Unsupported engagement source type.");
      refs.push([entity, source.source_id]);
    }
  const pixelId = kind === "campaign" ? item.shared_properties?.shared_pixel_id : item.pixel_id;
  if (pixelId && ["campaign", "adsquad", "segment"].includes(kind)) {
    const pixels = rows(
      await api.request(`/adaccounts/${accountId}/pixels`),
      "pixels",
      "pixel",
    );
    if (!pixels.some((p) => p.id === pixelId))
      throw new Error(
        "Pixel is not accessible through the selected ad account.",
      );
  }
  const appIds = [
    ...(item.event_sources?.MOBILE_APP ?? []),
    ...(item.mobile_app_properties?.mobile_app_id
      ? [item.mobile_app_properties.mobile_app_id]
      : []),
    ...(item.mobile_metadata?.mobile_snapkit_id
      ? [item.mobile_metadata.mobile_snapkit_id]
      : []),
  ];
  if (appIds.length) {
    const apps = rows(
      await api.request(`/adaccounts/${accountId}/mobile_apps`),
      "mobile_apps",
      "mobile_app",
    );
    if (appIds.some((mid) => !apps.some((app) => app.id === mid)))
      throw new Error(
        "Mobile app is not associated with the selected ad account.",
      );
  }
  if (kind === "adsquad")
    for (const t of item.targeting?.segments ?? []) {
      for (const sid of Array.isArray(t.segment_id)
        ? t.segment_id
        : t.segment_id
          ? [t.segment_id]
          : [])
        refs.push(["segment", sid]);
      for (const sid of t.segment_ids ?? []) refs.push(["segment", sid]);
    }
  if (kind === "lead_generation_form" && item.banner_media_id)
    refs.push(["media", item.banner_media_id]);
  if (kind === "creative" || kind === "creative_element") {
    for (const mid of [
      item.preview_properties?.preview_media_id,
      item.preview_properties?.logo_media_id,
      item.ad_to_lens_properties?.lens_media_id,
      item.app_install_properties?.icon_media_id,
      item.deep_link_properties?.icon_media_id,
      item.button_properties?.button_overlay_media_id,
      item.chat_properties?.wallpaper_media_id,
    ])
      if (mid) refs.push(["media", mid]);
    if (item.lead_generation_form_id)
      refs.push(["lead_generation_form", item.lead_generation_form_id]);
    if (item.preview_creative_id)
      refs.push(["creative", item.preview_creative_id]);
    for (const cid of item.composite_properties?.creative_ids ?? [])
      refs.push(["creative", cid]);
    if (item.collection_properties?.interaction_zone_id)
      refs.push([
        "interaction_zone",
        item.collection_properties.interaction_zone_id,
      ]);
  }
  if (kind === "interaction_zone")
    for (const eid of item.creative_element_ids ?? [])
      refs.push(["creative_element", eid]);
  if (refs.length > 100)
    throw new Error("At most 100 linked entities per edit.");
  for (const [entity, value] of refs) {
    const ref = entity === "segment" ? segmentId.parse(value) : id.parse(value);
    await api.entity(entity, ref, accountId);
  }
}
function registerAdvancedReads(c: Collector, api: SnapClient) {
  register(
    c,
    "snapchat_get_mobile_apps",
    "Read Snap App IDs associated with the selected ad account before creating app promotion campaigns or mobile retargeting audiences.",
    { ...account },
    (a) => api.request(`/adaccounts/${a.adAccountId}/mobile_apps`),
  );
  register(
    c,
    "snapchat_get_pixels",
    "Read the pixels associated with the selected account before configuring conversion optimization or website audiences.",
    { ...account },
    (a) => api.request(`/adaccounts/${a.adAccountId}/pixels`),
  );
  register(
    c,
    "snapchat_get_targeting_specs",
    "Read separately stored targeting specs, including configurations exceeding 500 criteria. These can be omitted from the ordinary ad squad response.",
    { ...account, adsquadId: id, ...page },
    async (a) => {
      await api.entity("adsquad", a.adsquadId, a.adAccountId);
      return api.request(
        `/adsquads/${a.adsquadId}/targeting_specs?` +
          new URLSearchParams({
            limit: String(a.limit),
            ...(a.cursor ? { cursor: a.cursor } : {}),
          }),
      );
    },
  );
  register(
    c,
    "snapchat_get_targeting_options",
    "Discover native targeting values before editing: countries, regions, languages, genders, interests and devices. Retains pagination; do not invent category IDs.",
    {
      ...account,
      category: z.enum([
        "countries",
        "regions",
        "metros",
        "postal_codes",
        "languages",
        "genders",
        "age_groups",
        "interests",
        "devices",
      ]),
      countryCode: z
        .string()
        .regex(/^[a-zA-Z]{2}$/)
        .optional(),
      ...page,
    },
    async (a) => {
      const paths: Row = {
        countries: "geo/country",
        languages: "demographics/languages",
        genders: "demographics/gender",
        age_groups: "demographics/age_group",
        interests: "v1/interests/scls",
        devices: "device/os_type",
      };
      let path = paths[a.category];
      if (!path) {
        if (!a.countryCode)
          throw new Error("countryCode is required for this category.");
        path = `geo/${a.countryCode.toLowerCase()}/${({ regions: "region", metros: "metro", postal_codes: "postal_code" } as Row)[a.category]}`;
      }
      await api.entity("adaccount", a.adAccountId, a.adAccountId);
      return api.request(
        "/targeting/" +
          path +
          "?" +
          new URLSearchParams({
            limit: String(a.limit),
            ...(a.cursor ? { cursor: a.cursor } : {}),
          }),
      );
    },
  );
  register(
    c,
    "snapchat_get_setup_guide",
    "Read Snapchat campaign objectives, audience workflows, creative format prerequisites and explicit limitations. Implementation is not proof of account eligibility or live delivery. Use before claiming all features are available.",
    {},
    async () => ({
      objectives: [
        "AWARENESS_AND_ENGAGEMENT",
        "TRAFFIC",
        "SALES",
        "LEADS",
        "APP_PROMOTION",
      ],
      workflow: [
        "get_write_schema",
        "create_campaign (PAUSED)",
        "create_adsquad (PAUSED)",
        "create_media + upload_media or multipart upload",
        "create_creative",
        "create_ad (PAUSED)",
        "update_status only after explicit activation",
      ],
      audiences: {
        customerLists:
          "create_segment FIRST_PARTY; update_audience_users takes plain emails or phones (hashed by the server) or SHA-256 digests; read targetable_status before use",
        lookalikes:
          "create_lookalike requires a seed segment owned by the selected account; insufficient seed size can prevent readiness",
        retargeting:
          "create_segment with PIXEL pixel_spec_object, MOBILE mobile_metadata, or ENGAGEMENT engagement_specs; requires the corresponding accessible event source",
        inclusionExclusion:
          "update_adsquad spec.targeting.segments; read existing targeting first because nested objects are replaced",
      },
      prerequisites: {
        sales:
          "A valid accessible pixel/event source and conversion events for conversion optimization.",
        appPromotion:
          "Advertiser-owned store app identifiers; Snap App ID/MMP/SKAN configuration where required.",
        leads:
          "WEB_VIEW for external forms, or create_lead_generation_form with default_end_page, then reference its ID in a LEAD_GENERATION creative.",
        story:
          "COMPOSITE creative with child creative IDs and preview_creative_id; its PREVIEW creative needs a PNG preview_media_id and the public profile.",
        collection:
          "Four or more creative elements combined into an interaction zone.",
        lens: "An accessible Lens asset prepared using Snap tools.",
        dynamic: "An accessible product catalog/set and dynamic template.",
      },
      uploads: {
        directMaxBytes: 10 * 1024 * 1024,
        multipartMaxBytes: MAX_UPLOAD_BYTES,
        partMaxBytes: CHUNK_BYTES,
        maxParts: 32,
      },
      limits: [
        "Test accounts do not establish delivery, attribution or nonzero performance accuracy.",
        "App, Lens, catalog, lead-form and seed-audience availability are external prerequisites, not inferred from tool availability.",
        "Reserved inventory and provider-restricted combinations may require Ads Manager or Snap enablement.",
        "URL imports, catalog/feed authoring and Lens authoring are not implemented.",
      ],
      docs: "https://developers.snap.com/marketing-api/Ads-API/campaigns",
    }),
  );
}
function registerAdvancedWrites(c: Collector, api: SnapClient) {
  register(
    c,
    "snapchat_update_segment",
    "Rename or edit retention/description of an audience segment. Unchanged fields are preserved. Local preview unless confirm true.",
    {
      ...account,
      segmentId,
      name: z
        .string()
        .min(1)
        .max(375)
        .describe("Audience display name.")
        .optional(),
      description: z
        .string()
        .max(2000)
        .optional()
        .describe("Audience description; empty string clears it."),
      retentionInDays: z
        .number()
        .int()
        .min(1)
        .max(9999)
        .optional()
        .describe("Retention days, subject to audience-type limits."),
      confirm,
    },
    async (a) => {
      const changes = {
        ...(a.name ? { name: a.name } : {}),
        ...(a.description !== undefined ? { description: a.description } : {}),
        ...(a.retentionInDays ? { retention_in_days: a.retentionInDays } : {}),
      };
      if (!Object.keys(changes).length)
        throw new Error("At least one edit is required.");
      if (!a.confirm)
        return {
          preview: true,
          segmentId: a.segmentId,
          changes,
          providerValidated: false,
        };
      const existing = await api.entity("segment", a.segmentId, a.adAccountId);
      return api.request(`/adaccounts/${a.adAccountId}/segments`, "PUT", {
        segments: [
          {
            id: existing.id,
            name: existing.name,
            retention_in_days: existing.retention_in_days,
            ...(existing.organization_id
              ? { organization_id: existing.organization_id }
              : {}),
            ...(existing.description !== undefined
              ? { description: existing.description }
              : {}),
            ...changes,
          },
        ],
      });
    },
  );
  register(
    c,
    "snapchat_update_audience_users",
    "Add or remove customer-list members: plain emails or phones, which the server normalizes and hashes with SHA-256, or digests you computed (EMAIL_SHA256, PHONE_SHA256, MOBILE_AD_ID_SHA256: emails trimmed and lowercased, phones as country-code digits, mobile IDs lowercase with hyphens). Never invent customer data. Preview returns counts, not hashes. Up to 10,000 per request; confirm true applies.",
    {
      ...account,
      segmentId,
      action: z
        .enum(["add", "remove"])
        .describe("Add or remove these hashed members."),
      schema: z
        .enum(["EMAIL_SHA256", "PHONE_SHA256", "MOBILE_AD_ID_SHA256"])
        .optional()
        .describe("Identifier type of hashes. Not needed with emails or phones."),
      hashes: z
        .array(z.string().regex(/^[a-f0-9]{64}$/))
        .min(1)
        .max(10000)
        .optional()
        .describe("Normalized identifiers hashed with SHA-256, lowercase hexadecimal."),
      emails: z.array(z.string().trim().min(3).max(320)).min(1).max(10000).optional().describe("Plain email addresses; the server normalizes and hashes them before upload."),
      phones: z.array(z.string().trim().min(6).max(32)).min(1).max(10000).optional().describe("Plain phone numbers in international format, e.g. +33612345678; the server normalizes and hashes them."),
      confirm,
    },
    async (raw: Record<string, any>) => {
      const given = [raw.hashes, raw.emails, raw.phones].filter((v) => v !== undefined).length;
      if (given !== 1) throw new Error("Give exactly one of hashes (with schema), emails or phones. Nothing was uploaded.");
      if (raw.hashes && !raw.schema) throw new Error("Give the schema of the hashes. Nothing was uploaded.");
      const a: Record<string, any> = {
        ...raw,
        schema: raw.emails ? "EMAIL_SHA256" : raw.phones ? "PHONE_SHA256" : raw.schema!,
        hashes: raw.emails
          ? toDigests(raw.emails.map((email: string) => ({ email })), "digits").map((m) => m.emailSha256!)
          : raw.phones
            ? toDigests(raw.phones.map((phone: string) => ({ phone })), "digits").map((m) => m.phoneSha256!)
            : raw.hashes!,
      };
      if (!a.confirm)
        return {
          preview: true,
          segmentId: a.segmentId,
          action: a.action,
          schema: a.schema,
          count: a.hashes.length,
          providerValidated: false,
        };
      const segment = await api.entity("segment", a.segmentId, a.adAccountId);
      if (segment.source_type !== "FIRST_PARTY")
        throw new Error(
          "Members can only be uploaded to a FIRST_PARTY customer list.",
        );
      return api.request(
        `/segments/${a.segmentId}/users`,
        a.action === "add" ? "POST" : "DELETE",
        {
          users: [
            { schema: [a.schema], data: a.hashes.map((h: string) => [h]) },
          ],
        },
      );
    },
  );
  register(
    c,
    "snapchat_create_lookalike",
    "Create a lookalike audience from an owned customer-list seed. Provider eligibility and sufficient seed size still apply; creation does not guarantee targetable_status READY. Preview unless confirm true.",
    {
      ...account,
      name: z.string().min(1).max(375).describe("Audience display name."),
      seedSegmentId: segmentId,
      countries: z
        .array(z.string().regex(/^[A-Z]{2}$/))
        .min(1)
        .max(20)
        .describe("Uppercase ISO 3166-1 country codes for the lookalike."),
      type: z
        .enum(["BALANCE", "SIMILARITY", "REACH"])
        .default("BALANCE")
        .describe("Lookalike similarity versus reach preference."),
      retentionInDays: z
        .number()
        .int()
        .min(1)
        .max(180)
        .default(180)
        .describe("Lookalike retention, at most 180 days."),
      confirm,
    },
    async (a) => {
      const item = {
        ad_account_id: a.adAccountId,
        name: a.name,
        source_type: "LOOKALIKE",
        retention_in_days: a.retentionInDays,
        creation_spec: {
          seed_segment_id: a.seedSegmentId,
          countries: a.countries,
          type: a.type,
        },
      };
      if (!a.confirm)
        return {
          preview: true,
          payload: { segments: [item] },
          providerValidated: false,
        };
      const seed = await api.entity("segment", a.seedSegmentId, a.adAccountId);
      if (seed.source_type !== "FIRST_PARTY")
        throw new Error(
          "A lookalike seed must be a FIRST_PARTY customer list.",
        );
      return api.request(`/adaccounts/${a.adAccountId}/segments`, "POST", {
        segments: [item],
      });
    },
  );
  register(
    c,
    "snapchat_init_media_upload",
    "Initialize a chunked video upload, up to 256 MiB across at most 32 parts of 8 MiB. Returns upload_id, add_path and finalize_path to use for subsequent calls. Preview unless confirm true.",
    {
      ...account,
      mediaId: id,
      fileName: z
        .string()
        .regex(/^[a-zA-Z0-9_.-]+$/)
        .describe("Video filename including extension, without directories."),
      fileSize: z
        .number()
        .int()
        .min(1)
        .max(MAX_UPLOAD_BYTES)
        .describe("Total decoded video size in bytes, at most 256 MiB."),
      numberOfParts: z
        .number()
        .int()
        .min(1)
        .max(32)
        .describe("Number of nonempty parts, each at most 8 MiB."),
      confirm,
    },
    async (a) => {
      if (
        a.fileSize > a.numberOfParts * CHUNK_BYTES ||
        a.numberOfParts > a.fileSize
      )
        throw new Error("Choose enough nonempty parts, each at most 8 MiB.");
      if (!a.confirm)
        return {
          preview: true,
          mediaId: a.mediaId,
          fileSize: a.fileSize,
          numberOfParts: a.numberOfParts,
          providerValidated: false,
        };
      const media = await api.entity("media", a.mediaId, a.adAccountId);
      if (media.type !== "VIDEO")
        throw new Error("Chunked upload requires VIDEO media.");
      const form = new FormData();
      form.append("file_name", a.fileName);
      form.append("file_size", String(a.fileSize));
      form.append("number_of_parts", String(a.numberOfParts));
      return api.request(
        `/media/${a.mediaId}/multipart-upload-v2?action=INIT`,
        "POST",
        form,
      );
    },
  );
  register(
    c,
    "snapchat_upload_media_part",
    "Upload one video part, at most 8 MiB decoded. Use the exact add_path and upload_id returned by init_media_upload. Preview never sends bytes.",
    {
      ...account,
      mediaId: id,
      uploadId: id,
      addPath: z
        .string()
        .max(300)
        .describe("Exact add_path returned by upload initialization."),
      partNumber: z
        .number()
        .int()
        .min(1)
        .max(32)
        .describe("One-based part number from 1 through numberOfParts."),
      base64: z
        .string()
        .max(11200000)
        .describe(
          "Base64-encoded bytes of this part, without a data URL prefix.",
        ),
      confirm,
    },
    async (a) => {
      const path = uploadPath(a.addPath, a.mediaId, "ADD");
      const binary = atob(a.base64);
      if (!binary.length || binary.length > CHUNK_BYTES)
        throw new Error("Each part must be 1 byte to 8 MiB.");
      if (!a.confirm)
        return {
          preview: true,
          mediaId: a.mediaId,
          partNumber: a.partNumber,
          bytes: binary.length,
          providerValidated: false,
        };
      await api.entity("media", a.mediaId, a.adAccountId);
      const form = new FormData();
      form.append("upload_id", a.uploadId);
      form.append("part_number", String(a.partNumber));
      form.append(
        "file",
        new Blob([Buffer.from(binary, "latin1")]),
        "part.bin",
      );
      return { ...await api.request(path, "POST", form, true, true), mediaId: a.mediaId };
    },
  );
  register(
    c,
    "snapchat_finalize_media_upload",
    "Finalize a video upload after all parts succeeded. Use the exact finalize_path and upload_id returned by init_media_upload. Preview unless confirm true.",
    {
      ...account,
      mediaId: id,
      uploadId: id,
      finalizePath: z
        .string()
        .max(300)
        .describe("Exact finalize_path returned by upload initialization."),
      confirm,
    },
    async (a) => {
      const path = uploadPath(a.finalizePath, a.mediaId, "FINALIZE");
      if (!a.confirm)
        return {
          preview: true,
          mediaId: a.mediaId,
          uploadId: a.uploadId,
          providerValidated: false,
        };
      await api.entity("media", a.mediaId, a.adAccountId);
      const form = new FormData();
      form.append("upload_id", a.uploadId);
      return { ...await api.request(path, "POST", form, true, true), mediaId: a.mediaId };
    },
  );
}
function uploadPath(path: string, mediaId: string, action: string): string {
  if (
    !new RegExp(
      "^/(?:[a-z]{2,16}/)?v1/media/" +
        mediaId +
        "/multipart-upload-v2\\?action=" +
        action +
        "$",
    ).test(path)
  )
    throw new Error("Upload path must match this media ID and action on Snap.");
  return path;
}

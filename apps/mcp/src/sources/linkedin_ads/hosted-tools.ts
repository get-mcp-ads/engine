import { registerLinkedInSurfaceTools } from "./platforms/linkedin/surface-tools";
import { z } from "zod";
import { descriptionOf } from "../../json-schema";
import type { ToolShape } from "../../registry";
import type { Creative } from "../../creatives";
import { LinkedInAdsApi, nativeEntityId, type NativeObject } from "./native";
import { LinkedInClient } from "./platforms/linkedin/client";
import { registerLinkedInTools } from "./platforms/linkedin/tools";
import { registerLinkedInResources } from "./platforms/linkedin/resources";

export type HostedLinkedInConfig = {
  accessToken: string;
  allowedAccountIds: string[];
  jobSigningKey: string;
  scope?: string;
};
type Collector = {
  tool: (
    name: string,
    description: string,
    shape: ToolShape,
    handler: (args: any) => Promise<unknown>,
  ) => void;
  resource?: any;
};

const fieldDescriptions: Record<string, string> = {
  name: "Name stored in LinkedIn; does not rename source files or organic posts.",
  campaignGroupId: "Numeric parent campaign-group ID in the selected account.",
  campaignId: "Numeric parent campaign ID in the selected account.",
  objectiveType:
    "Native objective; must be compatible with the campaign type and ad format.",
  dailyBudget:
    'Daily budget in currency units, not minor units: amount "20.00" with currencyCode "EUR".',
  unitCost: "Maximum bid in account currency units, not cents.",
  costType:
    "Native bidding basis: CPC per click or CPM per thousand impressions.",
  locale: "Two-letter campaign language and country codes.",
  targetingCriteria:
    "Native LinkedIn targeting criteria with facet keys and entity URNs; use targeting lookup first.",
  runSchedule:
    "UTC epoch timestamps in milliseconds; optional end must be later than start.",
  mediaId:
    "Exact urn:li:image or urn:li:video associated with the selected account library.",
  commentary:
    "Sponsored post copy. The created post is excluded from organic feed distribution.",
  landingPage:
    "HTTPS click destination; separate from the image/video download URL.",
  image: "Exact image URN already uploaded into the selected account library.",
  headline: "Text ad headline, up to 25 characters.",
  description: "Text ad body, up to 75 characters.",
  creativeId:
    "Numeric ad ID or urn:li:sponsoredCreative ID in the selected account.",
  sourceCreativeId:
    "Existing ad to copy, verified within the selected account.",
  receipt:
    "Signed initialization receipt returned by linkedin_initialize_upload; preserve it exactly.",
  partReceipts:
    "Signed receipts returned by linkedin_upload_part, one for every video part.",
  facet: "Native targeting facet URN; defaults to location targeting.",
  intendedStatuses:
    "Filter by native configured ad statuses, not effective delivery status.",
  campaignGroupIds: "Restrict reporting to these owned campaign-group IDs.",
  creativeIds: "Restrict reporting to these owned creative IDs.",
  campaignType: "Native campaign format filter.",
  sortField: "Native field used to order the returned campaign page.",
  sortOrder: "Ascending or descending native result ordering.",
  fileSizeBytes:
    "Exact binary file size in bytes; images up to 8 MiB, videos up to 200 MiB.",
  start: "Zero-based offset in the media library page.",
  timeGranularity: "Native reporting aggregation interval.",
  mediaLibraryStatus:
    "Archive or restore the library listing; does not replace binary content or alter ad status.",
  partIndex: "Zero-based part index returned during upload initialization.",
  bytesBase64:
    "Base64 encoding of the exact required part bytes, up to 8 MiB decoded.",
  kind: "Native resource type to read or modify.",
  entityId:
    "Native numeric ID or sponsoredCreative URN; account ownership is verified.",
  fields:
    "Only these supplied fields are changed. Nested values replace the corresponding native object.",
  query: "Search text used by the native targeting lookup.",
  limit:
    "Maximum results in this page; inspect paging/coverage for additional data.",
  pageToken:
    "Opaque nextPageToken from the preceding response; omit for the first page.",
  adIds: "Exact ad IDs to resolve instead of listing a page, up to ten.",
  type: "TEXT_AD for text ads, SPONSORED_UPDATES for sponsored image or video posts.",
};
function described(shape: ToolShape): ToolShape {
  return Object.fromEntries(
    Object.entries(shape).map(([key, value]) => [
      key,
      descriptionOf(value) ? value : value.describe(fieldDescriptions[key] ?? key),
    ]),
  );
}
const id = z.string().regex(/^\d+$/),
  name = z.string().min(1).max(200);
const account = {
  adAccountId: id.describe(
    "Selected LinkedIn advertising account, numeric ID.",
  ),
};
const confirm = z
  .boolean()
  .default(false)
  .describe(
    "Preview unless true. Apply only after explicit approval, in a selected account with native write permission.",
  );
const mediaId = z.string().regex(/^urn:li:(image|video):[A-Za-z0-9_-]+$/);
const safeUrl = z
  .string()
  .url()
  .refine((v) => {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password;
  }, "HTTPS URL required");
const ok = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
});
const accountUrn = (a: string) => `urn:li:sponsoredAccount:${a}`;
function scope(config: HostedLinkedInConfig, a: string) {
  if (!config.allowedAccountIds?.includes(a))
    throw new Error("LinkedIn account is not selected in this workspace.");
}
class LinkedInRefusal extends Error {
  constructor(message: string, readonly details: Record<string, unknown> = {}) { super(message); }
}
const refusalStatus = (error: unknown) => {
  const m = /^linkedin_http_(4\d\d):/.exec(String((error as Error)?.message));
  return m && !["408", "429"].includes(m[1]) ? Number(m[1]) : undefined;
};
const inReview = (creative: NativeObject) => creative.review?.status === "PENDING";
function register(c: Collector, config: HostedLinkedInConfig, write: boolean) {
  return (
    n: string,
    d: string,
    s: ToolShape,
    h: (a: any, api: LinkedInAdsApi) => Promise<any>,
  ) =>
    c.tool(n, d, described({ ...account, ...s }), async (raw) => {
      let applied = false;
      try {
        const a = z
          .object({ ...account, ...s })
          .strict()
          .parse(raw) as any;
        scope(config, a.adAccountId);
        const api = new LinkedInAdsApi(config.accessToken);
        if (write) {
          if (config.scope !== undefined && !config.scope.split(/[\s,]+/).includes("rw_ads"))
            throw new Error("LinkedIn write permission is missing. Reconnect LinkedIn Ads with rw_ads.");
          await api.requireWriteAccount(a.adAccountId);
          if (!a.confirm)
            return ok({
              applied: false,
              action: n,
              change: {
                ...a,
                bytesBase64: a.bytesBase64 ? "[file bytes omitted]" : undefined,
              },
              note: "Preview only. No mutation. Explicit confirmation is required.",
            });
          applied = true;
        }
        const result = await h(a, api);
        return ok(write ? { applied: true, action: n, ...result } : result);
      } catch (error) {
        const refused = error instanceof LinkedInRefusal;
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                error: String((error as Error).message).replaceAll(
                  config.accessToken,
                  "[redacted]",
                ),
                ...(refused
                  ? { applied: false, outcome: "rejected", ...error.details }
                  : { outcome: applied ? "verify_before_retry" : "not_applied" }),
                retrySafe: refused || !applied,
              }),
            },
          ],
        };
      }
    });
}
async function owned(
  api: LinkedInAdsApi,
  a: string,
  kind: string,
  value: string,
) {
  if (!/^\d+$/.test(value) && !/^urn:li:sponsoredCreative:\d+$/.test(value))
    throw new Error("Invalid entity ID");
  const row = await api.read(
    `/adAccounts/${a}/${kind}/${encodeURIComponent(nativeEntityId(kind, value))}`,
  );
  if (row.account !== accountUrn(a))
    throw new Error("LinkedIn entity belongs to another account.");
  return row;
}
async function library(
  api: LinkedInAdsApi,
  a: string,
  kind: "images" | "videos",
  start = 0,
  count = 100,
) {
  return api.read(
    `/${kind}?q=associatedAccount&associatedAccount=${encodeURIComponent(accountUrn(a))}&start=${start}&count=${count}`,
  );
}
const mediaPages = new WeakMap<
  LinkedInAdsApi,
  Map<string, { rows: Map<string, any>; start: number; done: boolean }>
>();
async function asset(api: LinkedInAdsApi, a: string, urn: string) {
  const kind = urn.startsWith("urn:li:image:") ? "images" : "videos";
  let cache = mediaPages.get(api);
  if (!cache) {
    cache = new Map();
    mediaPages.set(api, cache);
  }
  const cacheKey = `${a}:${kind}`;
  let state = cache.get(cacheKey);
  if (!state) {
    state = { rows: new Map(), start: 0, done: false };
    cache.set(cacheKey, state);
  }
  while (!state.rows.has(urn) && !state.done && state.start < 1000) {
    const page = await library(api, a, kind, state.start, 100);
    const rows = page.elements ?? [];
    for (const row of rows) {
      if (row.mediaLibraryMetadata?.associatedAccount !== accountUrn(a))
        throw new Error("Media account mismatch");
      state.rows.set(row.id, row);
    }
    state.start += 100;
    state.done =
      rows.length < 100 &&
      !page.paging?.links?.some((l: any) => l.rel === "next");
  }
  const row = state.rows.get(urn);
  if (!row)
    throw new Error(
      "Media was not found in the selected account library (up to 1,000 entries inspected).",
    );
  return row;
}
function mediaUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      u.hostname.endsWith(".licdn.com")
      ? value
      : null;
  } catch {
    return null;
  }
}
function visual(row: any, ad?: any, landing?: string): Creative {
  const kind = row.id.startsWith("urn:li:video:") ? "video" : "image",
    url = mediaUrl(row.downloadUrl);
  return {
    id: ad ? `${ad.id}:${row.id}` : row.id,
    nativeAssetId: row.id,
    platform: "linkedin_ads",
    kind,
    name:
      ad?.name ||
      (ad ? `Ad ${ad.id}` : row.mediaLibraryMetadata?.assetName || row.id),
    nameSource: ad ? "ad" : "asset",
    assetName: row.mediaLibraryMetadata?.assetName,
    relatedAds: ad ? [{ id: ad.id, name: ad.name ?? null }] : undefined,
    thumbnail: kind === "image" ? url : mediaUrl(row.thumbnail),
    assetUrl: url,
    link: url,
    ...(kind === "video" && url ? { video: url, videoId: row.id } : {}),
    ...(landing ? { landingPageUrl: landing } : {}),
  };
}
export function registerLinkedInHostedTools(
  c: Collector,
  config: HostedLinkedInConfig,
) {
  const add = register(c, config, false);
  const reads = new Set([
    "linkedin_get_account_details",
    "linkedin_get_campaign_groups",
    "linkedin_get_campaigns",
    "linkedin_get_creatives",
    "linkedin_get_insights",
    "linkedin_run_statistics_report",
    "linkedin_get_demographics",
    "linkedin_get_revenue_attribution",
    "linkedin_get_delivery_status",
  ]);
  for (const registerReads of [registerLinkedInTools, registerLinkedInSurfaceTools]) registerReads(
    {
      tool(n: string, d: string, s: ToolShape, h: any) {
        if (!reads.has(n)) return;
        c.tool(n, d, described({ ...s, ...account }), async (raw) => {
          try {
            const a = z
              .object({ ...s, ...account })
              .strict()
              .parse(raw) as any;
            scope(config, a.adAccountId);
            const api = new LinkedInAdsApi(config.accessToken);
            for (const [key, kind] of Object.entries({
              campaignIds: "adCampaigns",
              campaignGroupIds: "adCampaignGroups",
              creativeIds: "creatives",
            }))
              for (const child of a[key] ?? [])
                await owned(
                  api,
                  a.adAccountId,
                  kind,
                  String(child).split(":").pop()!,
                );
            if (a.campaignGroupId)
              await owned(
                api,
                a.adAccountId,
                "adCampaignGroups",
                a.campaignGroupId.split(":").pop(),
              );
            return await h(a);
          } catch (e) {
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    error: String((e as Error).message).replaceAll(
                      config.accessToken,
                      "[redacted]",
                    ),
                    outcome: "not_applied",
                  }),
                },
              ],
            };
          }
        });
      },
    } as never,
    {
      accessToken: config.accessToken,
      apiVersion: "202608",
      logLevel: "error",
    },
  );
  if (c.resource) registerLinkedInResources(c as never);
  add(
    "linkedin_get_setup_guide",
    "Read account, supported formats and native LinkedIn write requirements before preparing changes.",
    {},
    async (a, api) => ({
      account: await api.read(`/adAccounts/${a.adAccountId}`),
      apiVersion: "202608",
      writes:
        "Selected authorized accounts only. Native account and organization permissions apply. Campaign groups contain campaigns; campaigns hold targeting/budget; creatives are the ads. Creations are DRAFT, organic feed distribution is NONE. Every write requires preview, explicit confirmation and a paid plan. Activation (linkedin_update_entity status or intendedStatus ACTIVE) only on explicit request; an activated ad serves after LinkedIn review. A DRAFT ad, even in review, is removed with linkedin_delete_draft_ad; other ads are archived.",
      formats: [
        "TEXT_AD",
        "SPONSORED_UPDATES image",
        "SPONSORED_UPDATES video",
      ],
      media:
        "Asset metadata can be renamed or archived; changing binary content requires a new upload. Uploaded videos process asynchronously. Library files are not proof of delivery.",
    }),
  );
  add(
    "linkedin_get_entity",
    "Read one campaign group, campaign or creative and verify account ownership.",
    {
      kind: z.enum(["adCampaignGroups", "adCampaigns", "creatives"]),
      entityId: z.string().regex(/^(\d+|urn:li:sponsoredCreative:\d+)$/),
    },
    async (a, api) => ({
      entity: await owned(api, a.adAccountId, a.kind, a.entityId),
    }),
  );
  add(
    "linkedin_find_targeting",
    "Look up native targeting URNs for a facet: countries, job titles, job functions, company sizes, interface languages, seniorities and more. Small fixed lists (job functions, company sizes, interface languages, seniorities, age ranges, years of experience) are listed in full and filtered by the optional query; open facets (locations, titles, skills, employers) are searched by query.",
    {
      query: z
        .string()
        .min(1)
        .max(100)
        .optional()
        .describe(
          "Search text. Required for searched facets such as locations or titles; optional filter on listed facets such as jobFunctions or staffCountRanges.",
        ),
      facet: z
        .string()
        .regex(/^(urn:li:adTargetingFacet:)?[A-Za-z]+$/)
        .default("urn:li:adTargetingFacet:locations")
        .describe(
          "Facet name or URN, for example locations, titles, jobFunctions, staffCountRanges, interfaceLocales, seniorities. Defaults to locations.",
        ),
      language: z.string().length(2).optional().describe("Language of the returned names, two letters. Defaults to en."),
      country: z.string().length(2).optional().describe("Country of the returned names, two letters. Defaults to US."),
    },
    async (a) => {
      const facet = targetingFacetUrn(a.facet);
      const listed = LISTED_FACETS.has(facet.slice(FACET_PREFIX.length));
      if (!listed && !a.query)
        throw new Error(
          `${facet} is searched by text: pass a query, for example the first letters of a title or a city.`,
        );
      const page = await new LinkedInClient({
        accessToken: config.accessToken,
        apiVersion: "202608",
        logLevel: "error",
      }).targetingEntities({
        finder: listed ? "adTargetingFacet" : "typeahead",
        facet,
        query: listed ? undefined : a.query,
        locale: {
          language: (a.language ?? "en").toLowerCase(),
          country: (a.country ?? "US").toUpperCase(),
        },
      });
      const needle = listed && a.query ? a.query.toLowerCase() : null;
      const elements = (page.elements ?? []).filter(
        (e: any) => !needle || String(e.name ?? "").toLowerCase().includes(needle),
      );
      return {
        facet,
        finder: listed ? "adTargetingFacet" : "typeahead",
        elements,
        count: elements.length,
        ...(needle ? { listedTotal: page.elements?.length ?? 0 } : {}),
        note: "Put each URN under its facet URN in targetingCriteria, for example { \"urn:li:adTargetingFacet:staffCountRanges\": [\"urn:li:staffCountRange:(11,50)\"] }.",
      };
    },
  );
  add(
    "linkedin_list_media",
    "List account image/video library files with download URLs and native processing status; not ad performance.",
    {
      kind: z.enum(["images", "videos"]),
      start: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(100).default(30),
    },
    async (a, api) => {
      const page = await library(api, a.adAccountId, a.kind, a.start, a.limit);
      const rows = page.elements ?? [];
      if (
        rows.some(
          (r: any) =>
            r.mediaLibraryMetadata?.associatedAccount !==
            accountUrn(a.adAccountId),
        )
      )
        throw new Error("Library account mismatch");
      return {
        media: rows,
        assets: rows.map((r: any) => visual(r)),
        paging: page.paging,
        coverage: {
          partial:
            rows.length >= a.limit ||
            !!page.paging?.links?.some((l: any) => l.rel === "next"),
        },
        note: "Signed download URLs expire; call again to refresh. Binary files cannot be replaced in place.",
      };
    },
  );
  add(
    "linkedin_get_media",
    "Refresh one image/video URL and verify library association.",
    { mediaId },
    async (a, api) => ({ media: await asset(api, a.adAccountId, a.mediaId) }),
  );
  add(
    "linkedin_list_ad_creatives",
    "Gallery of ad-linked images and playable videos with actual ad names. Separates landing URLs from media URLs. Does not report delivery.",
    {
      limit: z.number().int().min(1).max(50).default(20),
      pageToken: z.string().max(2000).optional(),
      adIds: z
        .array(z.string().regex(/^(\d+|urn:li:sponsoredCreative:\d+)$/))
        .max(10)
        .optional(),
    },
    async (a, api) => {
      const page = a.adIds
        ? {
            elements: await Promise.all(
              a.adIds.map((v: string) =>
                owned(api, a.adAccountId, "creatives", v),
              ),
            ),
            metadata: { nextPageToken: null },
          }
        : await new LinkedInClient({
            accessToken: config.accessToken,
            apiVersion: "202608",
            logLevel: "error",
          }).searchCreatives(a.adAccountId, {
            pageSize: a.limit,
            pageToken: a.pageToken,
          });
      const assets: Creative[] = [],
        warnings: string[] = [];
      for (const ad of page.elements ?? []) {
        try {
          if (ad.account !== accountUrn(a.adAccountId))
            throw new Error("Ad account mismatch");
          let media = ad.content?.textAd?.image,
            landing = ad.content?.textAd?.landingPage;
          const postUrn = ad.content?.reference;
          if (postUrn) {
            if (!/^urn:li:(share|ugcPost):\d+$/.test(postUrn))
              throw new Error("Unsupported post reference");
            const p = await api.read(`/posts/${encodeURIComponent(postUrn)}`);
            media = p.content?.media?.id;
            landing = p.contentLandingPage;
            if (!media) {
              warnings.push(
                `Ad ${ad.id}: unsupported or text-only post format; no substitute preview.`,
              );
              continue;
            }
          }
          if (!media || !mediaId.safeParse(media).success) {
            warnings.push(`Ad ${ad.id}: no supported image/video asset.`);
            continue;
          }
          const row = await asset(api, a.adAccountId, media);
          if (row.status !== "AVAILABLE")
            warnings.push(`Ad ${ad.id}: media status ${row.status}.`);
          assets.push(visual(row, ad, landing));
        } catch (e) {
          warnings.push(`Ad ${ad.id}: ${(e as Error).message}`);
        }
      }
      return {
        assets,
        warnings,
        nextPageToken: page.metadata?.nextPageToken ?? null,
        coverage: {
          partial: !!page.metadata?.nextPageToken || warnings.length > 0,
          scannedAds: page.elements?.length ?? 0,
          returnedAssets: assets.length,
        },
        note: "Ad inventory only. Test accounts cannot deliver.",
      };
    },
  );
}

const FACET_PREFIX = "urn:li:adTargetingFacet:";
const LISTED_FACETS = new Set([
  "jobFunctions",
  "staffCountRanges",
  "interfaceLocales",
  "seniorities",
  "ageRanges",
  "genders",
  "yearsOfExperienceRanges",
  "memberBehaviors",
  "buyerGroups",
  "companyCategory",
  "growthRate",
  "revenue",
]);
function targetingFacetUrn(value: string) {
  const urn = value.startsWith(FACET_PREFIX) ? value : `${FACET_PREFIX}${value}`;
  if (!/^urn:li:adTargetingFacet:[A-Za-z]+$/.test(urn))
    throw new Error(`"${value}" is not a LinkedIn targeting facet.`);
  return urn;
}
const targetingUrn = z
  .string()
  .regex(/^urn:li:[A-Za-z]+:([A-Za-z0-9_-]+|\(\d+,\d+\))$/);
const facetGroup = z
  .record(z.string(), z.array(targetingUrn).min(1))
  .transform((group, ctx) => {
    const out: Record<string, string[]> = {};
    for (const [facet, values] of Object.entries(group)) {
      try {
        out[targetingFacetUrn(facet)] = values;
      } catch (e) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: (e as Error).message });
        return z.NEVER;
      }
    }
    return out;
  });
const targeting = z
  .object({
    include: z
      .object({
        and: z
          .array(z.object({ or: facetGroup }).strict())
          .min(1)
          .max(15),
      })
      .strict(),
    exclude: z
      .object({ or: facetGroup })
      .strict()
      .optional(),
  })
  .strict();
const schedule = z
  .object({
    start: z.number().int().positive(),
    end: z.number().int().positive().optional(),
  })
  .strict()
  .refine((v) => !v.end || v.end > v.start, "End must be after start");
const money = z
  .object({
    amount: z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/)
      .refine((v) => Number(v) > 0),
    currencyCode: z.string().regex(/^[A-Z]{3}$/),
  })
  .strict();
const CALLS_TO_ACTION = [
  "LEARN_MORE",
  "APPLY",
  "DOWNLOAD",
  "VIEW_QUOTE",
  "SIGN_UP",
  "SUBSCRIBE",
  "REGISTER",
  "JOIN",
  "ATTEND",
  "REQUEST_DEMO",
  "SEE_MORE",
  "BUY_NOW",
  "SHOP_NOW",
] as const;
export function registerLinkedInHostedWrites(
  c: Collector,
  config: HostedLinkedInConfig,
) {
  const add = register(c, config, true);
  add(
    "linkedin_create_campaign_group",
    "Create a DRAFT campaign group in a selected authorized account. Preview by default.",
    { name, runSchedule: schedule, confirm },
    async (a, api) => ({
      result: await api.create(a.adAccountId, "adCampaignGroups", {
        account: accountUrn(a.adAccountId),
        name: a.name,
        status: "DRAFT",
        runSchedule: a.runSchedule,
      }),
    }),
  );
  add(
    "linkedin_create_campaign",
    "Create an inactive (DRAFT) text or sponsored-content campaign. LinkedIn campaigns hold budget, targeting and bid. Native compatibility still applies.",
    {
      name,
      campaignGroupId: id,
      type: z.enum(["TEXT_AD", "SPONSORED_UPDATES"]),
      objectiveType: z.enum([
        "WEBSITE_VISIT",
        "ENGAGEMENT",
        "VIDEO_VIEW",
        "BRAND_AWARENESS",
        "WEBSITE_CONVERSION",
        "LEAD_GENERATION",
      ]),
      dailyBudget: money,
      unitCost: money,
      costType: z.enum(["CPC", "CPM"]),
      locale: z
        .object({
          country: z.string().length(2),
          language: z.string().length(2),
        })
        .strict(),
      targetingCriteria: targeting,
      runSchedule: schedule,
      politicalIntent: z
        .enum(["NOT_POLITICAL", "POLITICAL"])
        .describe("Explicit advertiser declaration; do not infer."),
      confirm,
    },
    async (a, api) => {
      const acct = await api.requireWriteAccount(a.adAccountId);
      if (
        a.dailyBudget.currencyCode !== acct.currency ||
        a.unitCost.currencyCode !== acct.currency
      )
        throw new Error("Account currency mismatch");
      return {
        result: await api.create(a.adAccountId, "adCampaigns", {
          account: accountUrn(a.adAccountId),
          campaignGroup: `urn:li:sponsoredCampaignGroup:${a.campaignGroupId}`,
          name: a.name,
          type: a.type,
          objectiveType: a.objectiveType,
          status: "DRAFT",
          dailyBudget: a.dailyBudget,
          unitCost: a.unitCost,
          costType: a.costType,
          locale: a.locale,
          targetingCriteria: a.targetingCriteria,
          runSchedule: a.runSchedule,
          politicalIntent: a.politicalIntent,
          offsiteDeliveryEnabled: false,
          audienceExpansionEnabled: false,
        }),
      };
    },
  );
  add(
    "linkedin_create_text_ad",
    "Create a DRAFT text ad with an existing account-library image. Preview by default.",
    {
      name,
      campaignId: id,
      image: mediaId.refine((v) => v.startsWith("urn:li:image:")),
      headline: z.string().min(1).max(25),
      description: z.string().min(1).max(75),
      landingPage: safeUrl,
      confirm,
    },
    async (a, api) => {
      await asset(api, a.adAccountId, a.image);
      return {
        result: await api.create(a.adAccountId, "creatives", {
          account: accountUrn(a.adAccountId),
          campaign: `urn:li:sponsoredCampaign:${a.campaignId}`,
          name: a.name,
          intendedStatus: "DRAFT",
          content: {
            textAd: {
              headline: a.headline,
              description: a.description,
              landingPage: a.landingPage,
              image: a.image,
            },
          },
        }),
      };
    },
  );
  add(
    "linkedin_create_media_ad",
    "Create a DRAFT sponsored image/video ad, with a dark post (feedDistribution NONE). Carries the post copy, the headline shown under the media, the call-to-action button and its landing page. A video thumbnail is set at upload (linkedin_initialize_upload uploadThumbnail). Does not publish an organic feed post.",
    {
      name,
      campaignId: id,
      mediaId,
      commentary: z.string().min(1).max(3000),
      headline: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe(
          "Headline shown under the image or video (post media title), up to 200 characters, 70 recommended. Without it LinkedIn shows the ad name.",
        ),
      callToAction: z
        .enum(CALLS_TO_ACTION)
        .default("LEARN_MORE")
        .describe("Native call-to-action button label; it opens landingPage."),
      landingPage: safeUrl,
      confirm,
    },
    async (a, api) => {
      const row = await asset(api, a.adAccountId, a.mediaId);
      const acct = await api.requireWriteAccount(a.adAccountId);
      if (row.owner !== acct.reference || row.status !== "AVAILABLE")
        throw new Error(
          "Media must be AVAILABLE and owned by the campaign organization",
        );
      return {
        result: await api.createInline(
          a.adAccountId,
          a.campaignId,
          a.name,
          a.mediaId,
          {
            commentary: a.commentary,
            landingPage: a.landingPage,
            title: a.headline,
            callToAction: a.callToAction,
          },
        ),
      };
    },
  );
  add(
    "linkedin_update_entity",
    "Rename, pause, archive, activate or edit budget, schedule, targeting or text-ad content of an owned campaign group, campaign or ad (creative) in the selected account. Activate (status or intendedStatus ACTIVE) only on the person's explicit request; an activated ad goes to LinkedIn review and serves once approved. LinkedIn refuses PAUSED and ACTIVE on an ad still in review: a DRAFT ad is then removed with linkedin_delete_draft_ad, any other ad waits for its verdict (linkedin_get_creative_review_status). Nested settings replace the corresponding object.",
    {
      kind: z.enum(["adCampaignGroups", "adCampaigns", "creatives"]),
      entityId: z.string().regex(/^(\d+|urn:li:sponsoredCreative:\d+)$/),
      fields: z
        .object({
          name: name.optional(),
          status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional().describe("Campaign group or campaign status. ACTIVE starts delivery: only on explicit request."),
          intendedStatus: z.enum(["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"]).optional().describe("Ad (creative) status. ACTIVE submits the ad to LinkedIn review and starts delivery once approved: only on explicit request."),
          dailyBudget: money.optional(),
          unitCost: money.optional(),
          runSchedule: schedule.optional(),
          targetingCriteria: targeting.optional(),
          textAd: z
            .object({
              headline: z.string().min(1).max(25).optional(),
              description: z.string().min(1).max(75).optional(),
              landingPage: safeUrl.optional(),
              image: mediaId
                .refine((v) => v.startsWith("urn:li:image:"))
                .optional(),
            })
            .strict()
            .refine((v) => Object.keys(v).length > 0)
            .optional()
            .describe(
              "Partial text-ad content edit. Other existing text fields are preserved. Not applicable to sponsored posts.",
            ),
        })
        .strict()
        .refine((v) => Object.keys(v).length > 0),
      confirm,
    },
    async (a, api) => {
      const acct = await api.requireWriteAccount(a.adAccountId);
      for (const m of [a.fields.dailyBudget, a.fields.unitCost])
        if (m && m.currencyCode !== acct.currency)
          throw new Error("Account currency mismatch");
      if (
        a.kind === "creatives" &&
        Object.keys(a.fields).some(
          (k) => !["name", "intendedStatus", "textAd"].includes(k),
        )
      )
        throw new Error(
          "Ad updates support name, intendedStatus and textAd only.",
        );
      if (a.kind !== "creatives" && a.fields.intendedStatus)
        throw new Error("Use status for groups/campaigns");
      const fields = { ...a.fields };
      if (fields.textAd) {
        if (a.kind !== "creatives")
          throw new Error("textAd edits require a creative");
        const current = await owned(
          api,
          a.adAccountId,
          "creatives",
          a.entityId,
        );
        if (!current.content?.textAd)
          throw new Error(
            "This creative is not a text ad; create a new media ad to replace sponsored content.",
          );
        if (fields.textAd.image) {
          const image = await asset(api, a.adAccountId, fields.textAd.image);
          if (image.status !== "AVAILABLE")
            throw new Error("Replacement image is not AVAILABLE");
        }
        fields.content = {
          textAd: { ...current.content.textAd, ...fields.textAd },
        };
        delete fields.textAd;
      }
      const status = a.kind === "creatives" ? fields.intendedStatus : fields.status;
      const before = status ? await owned(api, a.adAccountId, a.kind, a.entityId) : undefined;
      const current = before?.[a.kind === "creatives" ? "intendedStatus" : "status"];
      if (status && current === status && Object.keys(fields).length === 1)
        return { result: { unchanged: true, status }, entity: before };
      let result;
      try {
        result = await api.update(a.adAccountId, a.kind, a.entityId, fields);
      } catch (error) {
        const code = refusalStatus(error);
        if (code === undefined) throw error;
        const review = a.kind === "creatives" && before && inReview(before);
        throw new LinkedInRefusal(
          `${(error as Error).message}${status && review
            ? ` LinkedIn is still reviewing this ad (review PENDING): it accepts neither PAUSED nor ACTIVE before APPROVED. ${current === "DRAFT"
              ? "To remove this DRAFT ad, use linkedin_delete_draft_ad; otherwise wait for its verdict (linkedin_get_creative_review_status) and send the same change again."
              : "Wait for its verdict (linkedin_get_creative_review_status), then send the same change again, or archive it (intendedStatus ARCHIVED)."}`
            : status && a.kind === "creatives" && current === "DRAFT" ? " A DRAFT ad that cannot change status is removed with linkedin_delete_draft_ad." : ""}`,
          { code, ...(review ? { reason: "creative_in_review", reviewStatus: before!.review.status } : {}), ...(current === "DRAFT" && a.kind === "creatives" ? { deleteWith: "linkedin_delete_draft_ad" } : {}) },
        );
      }
      const entity = await owned(api, a.adAccountId, a.kind, a.entityId);
      return {
        result,
        entity,
        ...(a.kind === "creatives" && status === "ACTIVE"
          ? { review: entity.review?.status ?? null, note: "An active ad serves only after LinkedIn approves it, under an ACTIVE campaign and campaign group. Follow it with linkedin_get_creative_review_status." }
          : {}),
      };
    },
  );
  for (const [level, param, kind] of [
    ["campaign_group", "campaignGroupId", "adCampaignGroups"],
    ["campaign", "campaignId", "adCampaigns"],
    ["ad", "adId", "creatives"],
  ] as const)
    add(
      `linkedin_rename_${level}`,
      `Rename an owned LinkedIn ${level === "ad" ? "ad (creative)" : level.replace("_", " ")} in the selected account. The name is the only thing that changes.`,
      {
        [param]: level === "ad" ? z.string().regex(/^(\d+|urn:li:sponsoredCreative:\d+)$/).describe("Creative ID or urn:li:sponsoredCreative URN.") : id,
        name,
        confirm,
      },
      async (a, api) => ({
        result: await api.update(a.adAccountId, kind, a[param], { name: a.name }),
        entity: await owned(api, a.adAccountId, kind, a[param]),
      }),
    );
  add(
    "linkedin_rename_ad_account",
    "Rename the selected LinkedIn ad account. The name is the only thing that changes.",
    { name, confirm },
    async (a, api) => ({ result: await api.renameAccount(a.adAccountId, a.name), account: await api.requireWriteAccount(a.adAccountId) }),
  );
  add(
    "linkedin_duplicate_ad",
    "Duplicate a selected account ad into a verified campaign as DRAFT, reusing its exact content reference. Does not duplicate campaign settings or activate delivery.",
    {
      sourceCreativeId: z
        .string()
        .regex(/^(\d+|urn:li:sponsoredCreative:\d+)$/),
      campaignId: id,
      name,
      confirm,
    },
    async (a, api) => {
      const source = await owned(
        api,
        a.adAccountId,
        "creatives",
        a.sourceCreativeId,
      );
      return {
        result: await api.create(a.adAccountId, "creatives", {
          account: accountUrn(a.adAccountId),
          campaign: `urn:li:sponsoredCampaign:${a.campaignId}`,
          name: a.name,
          intendedStatus: "DRAFT",
          content: source.content,
        }),
      };
    },
  );
  add(
    "linkedin_delete_draft_ad",
    "Delete one owned DRAFT ad (creative) in the selected account, LinkedIn's only way to remove an ad that never left DRAFT, including one it holds in review (such an ad can be neither paused nor archived). Refused for any other status: archive those with linkedin_update_entity intendedStatus ARCHIVED. Permanent; never part of a Launcher flow. Does not delete its source post or media.",
    {
      creativeId: z.string().regex(/^(\d+|urn:li:sponsoredCreative:\d+)$/),
      confirm,
    },
    async (a, api) => ({
      result: await api.deleteDraftCreative(a.adAccountId, a.creativeId),
    }),
  );
  add(
    "linkedin_initialize_upload",
    "Initialize image/video upload to selected authorized account library. Returns signed receipt for chunk upload/finalization. A video can declare a custom thumbnail, uploaded with linkedin_upload_thumbnail before finalization. No arbitrary upload host accepted.",
    {
      kind: z.enum(["image", "video"]),
      name,
      fileSizeBytes: z
        .number()
        .int()
        .positive()
        .max(200 * 1024 * 1024),
      uploadThumbnail: z
        .boolean()
        .default(false)
        .describe(
          "Video only: reserve a custom thumbnail (JPG or PNG). LinkedIn then requires it before the ad can serve; without it LinkedIn picks a frame.",
        ),
      confirm,
    },
    async (a, api) => {
      if (a.kind === "image" && a.fileSizeBytes > 8 * 1024 * 1024)
        throw new Error("Image limit is 8 MiB");
      if (a.kind === "image" && a.uploadThumbnail)
        throw new Error("Only videos take a thumbnail");
      const r =
        a.kind === "image"
          ? await api.initializeImage(a.adAccountId, true, a.name)
          : await api.initializeVideo(a.adAccountId, a.fileSizeBytes, a.name, a.uploadThumbnail);
      const v = r.value;
      if (!v) throw new Error("Missing upload initialization result");
      if (a.uploadThumbnail && !v.thumbnailUploadUrl)
        throw new Error("LinkedIn returned no thumbnail upload URL");
      const payload = {
        accountId: a.adAccountId,
        kind: a.kind,
        mediaId: v.image ?? v.video,
        size: a.fileSizeBytes,
        value: v,
        expires: Math.min(
          Date.now() + 3600000,
          v.uploadUrlsExpireAt ?? v.uploadUrlExpiresAt ?? Infinity,
        ),
      };
      return {
        mediaId: payload.mediaId,
        receipt: await sign(config.jobSigningKey, payload),
        parts:
          a.kind === "image"
            ? [{ index: 0, firstByte: 0, lastByte: a.fileSizeBytes - 1 }]
            : (v.uploadInstructions ?? []).map((p: any, i: number) => ({
                index: i,
                firstByte: p.firstByte,
                lastByte: p.lastByte,
              })),
        ...(a.uploadThumbnail ? { thumbnail: "linkedin_upload_thumbnail" } : {}),
        next: "linkedin_upload_part",
      };
    },
  );
  add(
    "linkedin_upload_part",
    "Upload one base64 file part using the signed initialization receipt. Up to 8 MiB decoded; file bytes stay at LinkedIn. No token sent to upload host.",
    {
      receipt: z.string().max(60000),
      partIndex: z.number().int().min(0),
      bytesBase64: z.string().max(12 * 1024 * 1024),
      confirm,
    },
    async (a) => {
      const p = await verify(config.jobSigningKey, a.receipt, a.adAccountId);
      const v = p.value;
      const part =
        p.kind === "image"
          ? { uploadUrl: v.uploadUrl, firstByte: 0, lastByte: p.size - 1 }
          : v.uploadInstructions?.[a.partIndex];
      if (!part || (p.kind === "image" && a.partIndex !== 0))
        throw new Error("Invalid part index");
      const u = uploadUrl(part.uploadUrl);
      const bytes = decoded(a.bytesBase64);
      if (
        bytes.length !== part.lastByte - part.firstByte + 1 ||
        bytes.length > 8 * 1024 * 1024
      )
        throw new Error("Part length mismatch");
      const response = await fetch(u, {
        method: "PUT",
        body: bytes,
        redirect: "manual",
        signal: AbortSignal.timeout(60000),
        headers: { "content-type": "application/octet-stream" },
      });
      if (!response.ok) throw new Error(`Upload HTTP ${response.status}`);
      const etag = response.headers.get("etag");
      if (p.kind === "video" && !etag)
        throw new Error("Missing uploaded video part ID");
      return {
        mediaId: p.mediaId,
        partIndex: a.partIndex,
        partReceipt: await sign(config.jobSigningKey, {
          accountId: a.adAccountId,
          mediaId: p.mediaId,
          index: a.partIndex,
          etag,
          expires: p.expires,
        }),
        next:
          p.kind === "video"
            ? "linkedin_finalize_upload"
            : "linkedin_get_media",
      };
    },
  );
  add(
    "linkedin_upload_thumbnail",
    "Upload the custom thumbnail of a video declared with uploadThumbnail, using its signed initialization receipt. JPG or PNG, up to 2 MiB decoded. Run it before linkedin_finalize_upload and pass the returned thumbnailReceipt there.",
    {
      receipt: z.string().max(60000),
      bytesBase64: z.string().max(3 * 1024 * 1024),
      confirm,
    },
    async (a) => {
      const p = await verify(config.jobSigningKey, a.receipt, a.adAccountId);
      if (p.kind !== "video" || !p.value.thumbnailUploadUrl)
        throw new Error("This upload did not reserve a thumbnail; initialize the video with uploadThumbnail true.");
      const u = uploadUrl(p.value.thumbnailUploadUrl);
      const bytes = decoded(a.bytesBase64);
      const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
        png = [0x89, 0x50, 0x4e, 0x47].every((b, i) => bytes[i] === b);
      if (!jpeg && !png) throw new Error("Thumbnail must be a JPG or PNG");
      if (bytes.length > 2 * 1024 * 1024) throw new Error("Thumbnail limit is 2 MiB");
      const response = await fetch(u, {
        method: "PUT",
        body: bytes,
        redirect: "manual",
        signal: AbortSignal.timeout(60000),
        headers: {
          "content-type": "application/octet-stream",
          "media-type-family": "STILLIMAGE",
        },
      });
      if (!response.ok) throw new Error(`Thumbnail upload HTTP ${response.status}`);
      return {
        mediaId: p.mediaId,
        thumbnailReceipt: await sign(config.jobSigningKey, {
          accountId: a.adAccountId,
          mediaId: p.mediaId,
          thumbnail: true,
          expires: p.expires,
        }),
        next: "linkedin_finalize_upload",
      };
    },
  );
  add(
    "linkedin_finalize_upload",
    "Finalize a video after all signed parts were uploaded. Check processing with linkedin_get_media until AVAILABLE; never substitute the cover for video.",
    {
      receipt: z.string().max(60000),
      partReceipts: z.array(z.string().max(3000)).min(1).max(100),
      thumbnailReceipt: z
        .string()
        .max(3000)
        .optional()
        .describe("Signed receipt returned by linkedin_upload_thumbnail; required when the upload reserved a thumbnail."),
      confirm,
    },
    async (a, api) => {
      const p = await verify(config.jobSigningKey, a.receipt, a.adAccountId);
      if (p.kind !== "video")
        throw new Error("Only videos require finalization");
      if (p.value.thumbnailUploadUrl) {
        if (!a.thumbnailReceipt)
          throw new Error("Upload the reserved thumbnail with linkedin_upload_thumbnail first");
        const t = await verify(config.jobSigningKey, a.thumbnailReceipt, a.adAccountId);
        if (t.mediaId !== p.mediaId || t.thumbnail !== true)
          throw new Error("Thumbnail receipt belongs to another video");
      }
      const parts = await Promise.all(
        a.partReceipts.map((r: string) =>
          verify(config.jobSigningKey, r, a.adAccountId),
        ),
      );
      parts.sort((x, y) => x.index - y.index);
      if (
        parts.length !== p.value.uploadInstructions.length ||
        parts.some(
          (r, i) => r.index !== i || r.mediaId !== p.mediaId || !r.etag,
        )
      )
        throw new Error("Missing or mismatched upload parts");
      return {
        mediaId: p.mediaId,
        result: await api.finalizeVideo(
          a.adAccountId,
          p.mediaId,
          p.value.uploadToken,
          parts.map((r) => r.etag),
        ),
      };
    },
  );
  add(
    "linkedin_update_media",
    "Rename or archive an owned account-library image/video. Binary content is immutable; upload a new asset to replace it.",
    {
      mediaId,
      name: name.optional(),
      mediaLibraryStatus: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
      confirm,
    },
    async (a, api) => {
      if (!a.name && !a.mediaLibraryStatus)
        throw new Error("Provide name or status");
      await asset(api, a.adAccountId, a.mediaId);
      const result = await api.updateMedia(a.adAccountId, a.mediaId, {
        ...(a.name ? { assetName: a.name } : {}),
        ...(a.mediaLibraryStatus
          ? { mediaLibraryStatus: a.mediaLibraryStatus }
          : {}),
      });
      mediaPages.delete(api);
      return { result, media: await asset(api, a.adAccountId, a.mediaId) };
    },
  );
}
const b64 = (v: Uint8Array) =>
  btoa(Array.from(v, (c) => String.fromCharCode(c)).join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const unb64 = (v: string) =>
  Uint8Array.from(atob(v.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
function uploadUrl(value: string) {
  const u = new URL(value);
  if (
    u.protocol !== "https:" ||
    u.hostname !== "www.linkedin.com" ||
    u.port ||
    u.username ||
    u.password ||
    !u.pathname.startsWith("/dms-uploads/")
  )
    throw new Error("Untrusted upload URL");
  return u;
}
function decoded(value: string) {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0)
    throw new Error("Invalid base64");
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}
async function key(s: string) {
  if (!s || s.length < 32)
    throw new Error("Upload signing configuration missing");
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(s),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
async function sign(k: string, p: NativeObject) {
  const text = b64(new TextEncoder().encode(JSON.stringify(p)));
  return `${text}.${b64(new Uint8Array(await crypto.subtle.sign("HMAC", await key(k), new TextEncoder().encode(text))))}`;
}
async function verify(k: string, r: string, a: string) {
  const [text, sig, extra] = r.split(".");
  if (
    !text ||
    !sig ||
    extra ||
    !(await crypto.subtle.verify(
      "HMAC",
      await key(k),
      unb64(sig),
      new TextEncoder().encode(text),
    ))
  )
    throw new Error("Invalid upload receipt");
  const p = JSON.parse(new TextDecoder().decode(unb64(text)));
  if (
    p.accountId !== a ||
    typeof p.expires !== "number" ||
    p.expires < Date.now()
  )
    throw new Error("Upload receipt expired or account mismatch");
  return p;
}

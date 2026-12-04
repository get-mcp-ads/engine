import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { LinkedInConfig } from "../../config.js";
import { formatMcpToolError, LinkedInMcpError } from "../../core/errors.js";
import {
  accountId,
  accountUrn,
  campaignUrn,
  campaignGroupUrn,
  LinkedInClient,
  READ_ENDPOINT_ALLOWLIST,
  urnList,
} from "./client.js";
import { parseDate } from "./query-planner.js";
import { errorMessage, resolveNames } from "./tools.js";
import {
  facetUrn,
  serialiseTargetingCriteria,
  targetingFromCampaign,
  type TargetingCriteriaInput,
} from "./targeting-criteria.js";

const adAccountIdSchema = z
  .string()
  .describe("LinkedIn sponsored ad account, as the bare numeric ID or the full urn:li:sponsoredAccount URN.");

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const targetingSchema = z
  .object({
    include: z
      .array(z.record(z.string(), z.array(z.string())))
      .describe("Each entry is one OR group, keyed by facet name such as locations or industries. Groups are combined with AND."),
    exclude: z.record(z.string(), z.array(z.string())).optional().describe("A single OR group of facets to exclude."),
  })
  .describe(
    "Targeting written as JSON, for example { include: [ { locations: [\"urn:li:geo:105015875\"] }, { seniorities: [\"urn:li:seniority:6\"] } ] }. " +
      "The gateway turns it into the Rest.li expression LinkedIn expects.",
  );

export function registerLinkedInSurfaceTools(server: McpServer, config: LinkedInConfig): void {
  const client = new LinkedInClient(config);

  server.tool(
    "linkedin_get_creative_review_status",
    "Read the review verdict of LinkedIn creatives, with the rejection reasons LinkedIn returned. " +
      "A rejected creative keeps a live campaign running with nothing to serve, which reads as a " +
      "budget problem until you look here.",
    {
      adAccountId: adAccountIdSchema,
      campaignIds: z.array(z.string()).optional(),
      onlyProblems: z.boolean().optional().describe("Keep only creatives that are rejected, under review or held. On by default."),
      pageSize: z.number().int().min(1).max(1000).optional(),
    },
    async (a) => {
      const { adAccountId, campaignIds, onlyProblems, pageSize } = a as {
        adAccountId: string;
        campaignIds?: string[];
        onlyProblems?: boolean;
        pageSize?: number;
      };
      try {
        const page = await client.searchCreatives(adAccountId, {
          campaigns: campaignIds,
          pageSize: pageSize ?? 200,
        });
        const all = (page.elements ?? []).map((creative) => ({
          id: creative.id,
          campaign: creative.campaign,
          intendedStatus: creative.intendedStatus,
          isServing: creative.isServing,
          reviewStatus: creative.review?.status ?? (creative.intendedStatus === "DRAFT" ? "NOT_STARTED" : undefined),
          rejectionReasons: creative.review?.rejectionReasons ?? [],
          servingHoldReasons: creative.servingHoldReasons ?? [],
        }));
        const problems = all.filter(
          (c) => c.reviewStatus !== "APPROVED" || (c.servingHoldReasons ?? []).length > 0,
        );
        const shown = onlyProblems === false ? all : problems;
        return ok({
          creatives: shown,
          counted: all.length,
          withProblems: problems.length,
          byReviewStatus: countBy(all.map((c) => c.reviewStatus ?? "UNKNOWN")),
          byRejectionReason: countBy(all.flatMap((c) => c.rejectionReasons)),
          note: "Review only starts when a creative leaves DRAFT, so a draft creative has no verdict rather than a pending one.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_revenue_attribution",
    "Read the LinkedIn Revenue Attribution Report: pipeline and closed won revenue from the CRM, " +
      "attributed to LinkedIn advertising. Only answers for accounts whose Business Manager has a " +
      "CRM connected, and only over a window of 30 to 366 days.",
    {
      adAccountId: adAccountIdSchema,
      pivots: z.array(z.enum(["ACCOUNT", "CAMPAIGN_GROUP", "CAMPAIGN"])).min(1).max(3).optional(),
      startDate: dateSchema,
      endDate: dateSchema.optional(),
      campaignIds: z.array(z.string()).optional(),
      campaignGroupIds: z.array(z.string()).optional(),
    },
    async (a) => {
      const args = a as Record<string, unknown>;
      try {
        const start = parseDate(String(args.startDate));
        const end = args.endDate ? parseDate(String(args.endDate)) : undefined;
        const page = await client.revenueAttribution({
          account: String(args.adAccountId),
          pivots: (args.pivots as string[] | undefined) ?? ["CAMPAIGN"],
          dateRange: { start, ...(end ? { end } : {}) },
          campaigns: args.campaignIds as string[] | undefined,
          campaignGroups: args.campaignGroupIds as string[] | undefined,
        });
        return ok({
          rows: page.elements ?? [],
          rowCount: page.elements?.length ?? 0,
          requirements: [
            "The ad account has to be claimed in a Business Manager with Salesforce, Dynamics 365 or HubSpot connected.",
            "The first data can take up to 72 hours to appear after the CRM is connected.",
            "The window must be between 30 and 366 days.",
            "openOpportunities and opportunityAmountInUsd are returned only when the range ends today in UTC.",
          ],
          ...(page.elements?.length
            ? {}
            : { note: "An empty result usually means no CRM is connected to this account, not that nothing converted." }),
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_targeting_facets",
    "List the LinkedIn targeting facets: the categories you can target on, with the finder each " +
      "one supports. Read this before asking for entities, because a facet that only supports " +
      "typeahead returns nothing when listed in full.",
    {},
    async () => {
      try {
        const page = await client.targetingFacets();
        return ok({
          facets: (page.elements ?? []).map((facet) => ({
            name: facet.facetName,
            urn: facet.adTargetingFacetUrn,
            entityTypes: facet.entityTypes,
            finders: facet.availableEntityFinders,
          })),
          count: page.elements?.length ?? 0,
          note: "Locations and profileLocations only answer through typeahead since the Bing geo migration. Member group targeting is disabled in the EEA and Switzerland.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_targeting_entities",
    "Look up the values of a LinkedIn targeting facet: list them, search them by text, or find " +
      "entities similar to one you already target. This is how a name such as a job title or a " +
      "city becomes the URN a campaign actually stores.",
    {
      facet: z.string().describe("Facet name or URN, for example locations, industries, seniorities, titles, skills."),
      finder: z
        .enum(["adTargetingFacet", "typeahead", "similarEntities"])
        .optional()
        .describe("adTargetingFacet lists everything, typeahead searches, similarEntities expands from URNs you already use. Defaults to typeahead when a query is given."),
      query: z.string().optional().describe("Partial text to search for. Required for typeahead."),
      entities: z.array(z.string()).optional().describe("Seed URNs for similarEntities."),
      entityType: z.string().optional().describe("Restrict to one entity type, for example COMPANY or TITLE."),
      language: z.string().length(2).optional(),
      country: z.string().length(2).optional(),
    },
    async (a) => {
      const args = a as Record<string, unknown>;
      try {
        const finder =
          (args.finder as "adTargetingFacet" | "typeahead" | "similarEntities" | undefined) ??
          (args.query ? "typeahead" : "adTargetingFacet");
        if (finder === "typeahead" && !args.query) {
          throw new LinkedInMcpError("The typeahead finder needs a query.", 400);
        }
        if (finder === "similarEntities" && !(args.entities as string[] | undefined)?.length) {
          throw new LinkedInMcpError("The similarEntities finder needs at least one seed URN in entities.", 400);
        }
        const page = await client.targetingEntities({
          finder,
          facet: facetUrn(String(args.facet)),
          query: args.query as string | undefined,
          entities: args.entities as string[] | undefined,
          entityType: args.entityType as string | undefined,
          locale: {
            language: String(args.language ?? "en").toLowerCase(),
            country: String(args.country ?? "US").toUpperCase(),
          },
        });
        return ok({
          finder,
          entities: page.elements ?? [],
          count: page.elements?.length ?? 0,
          total: page.paging?.total,
          note: "Most facets cap a campaign at 100 entities. Employers, past employers, all employers, geos and profile geos allow 200.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_campaign_targeting",
    "Read the targeting of LinkedIn campaigns and resolve it to readable names. The stored " +
      "criteria is a boolean tree of URNs, which is unreadable until every URN has a name next " +
      "to it.",
    {
      adAccountId: adAccountIdSchema,
      campaignIds: z.array(z.string()).optional().describe("Defaults to every non archived campaign in the account."),
      resolveNames: z.boolean().optional().describe("Resolve the URNs to names. On by default."),
    },
    async (a) => {
      const { adAccountId, campaignIds, resolveNames: wantNames } = a as {
        adAccountId: string;
        campaignIds?: string[];
        resolveNames?: boolean;
      };
      try {
        const page = await client.searchCampaigns(adAccountId, { test: false, pageSize: 200 });
        const wanted = campaignIds?.map((id) => String(id).replace(/^urn:li:sponsoredCampaign:/, ""));
        const campaigns = (page.elements ?? []).filter(
          (c) => !wanted || wanted.includes(String(c.id)),
        );

        const allUrns = campaigns.flatMap((c) => collectUrns(c.targetingCriteria));
        const names = wantNames === false ? {} : await resolveNames_(client, allUrns);

        return ok({
          campaigns: campaigns.map((campaign) => ({
            id: campaign.id,
            name: campaign.name,
            status: campaign.status,
            audienceExpansionEnabled: campaign.audienceExpansionEnabled,
            offsiteDeliveryEnabled: campaign.offsiteDeliveryEnabled,
            targeting: describeTargeting(campaign.targetingCriteria, names),
            targetingCriteria: campaign.targetingCriteria,
          })),
          count: campaigns.length,
          resolvedNames: Object.keys(names).length,
          note: "audienceExpansionEnabled widens the audience beyond what the criteria say, and offsiteDeliveryEnabled sends impressions to the LinkedIn Audience Network. Both change who is reached without changing the criteria.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_estimate_audience",
    "Estimate how many LinkedIn members match a targeting criteria, before a campaign exists. " +
      "LinkedIn needs at least 300 members to run a campaign and returns 0 below that threshold " +
      "rather than the real number.",
    {
      targetingCriteria: targetingSchema.optional(),
      fromCampaignId: z.string().optional().describe("Reuse the targeting of an existing campaign instead of writing it out. Needs adAccountId."),
      adAccountId: adAccountIdSchema.optional().describe("Required with fromCampaignId."),
    },
    async (a) => {
      const args = a as Record<string, unknown>;
      try {
        const criteria = await resolveCriteria(client, args);
        const page = await client.audienceCounts(serialiseTargetingCriteria(criteria));
        const first = (page.elements ?? [])[0] as { active?: number; total?: number } | undefined;
        return ok({
          total: first?.total ?? 0,
          active: first?.active ?? 0,
          runnable: (first?.total ?? 0) >= 300,
          reading:
            "total is a rounded approximation of everyone who matches, and reads 0 when the audience is under 300. active counts the members more likely to visit LinkedIn. Neither is a reach forecast.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_bid_guidance",
    "Read the minimum, maximum and suggested bid LinkedIn returns for a given audience, campaign " +
      "type and bid type, plus the daily budget floor and ceiling. This is what Campaign Manager " +
      "shows next to the bid field.",
    {
      adAccountId: adAccountIdSchema,
      campaignType: z.enum(["TEXT_AD", "SPONSORED_UPDATES", "SPONSORED_INMAILS"]),
      bidType: z.enum(["CPM", "CPC", "CPV"]),
      matchType: z.enum(["EXACT", "AUDIENCE_EXPANDED"]).optional().describe("Defaults to EXACT."),
      targetingCriteria: targetingSchema.optional(),
      fromCampaignId: z.string().optional().describe("Reuse the targeting of an existing campaign."),
      objectiveType: z.string().optional(),
      optimizationTargetType: z.string().optional(),
      dailyBudget: z.number().positive().optional().describe("Daily budget the suggestion should assume, in the account currency."),
      currency: z.string().length(3).optional(),
      countryCode: z.string().length(2).optional(),
    },
    async (a) => {
      const args = a as Record<string, unknown>;
      try {
        const criteria = await resolveCriteria(client, args);
        const account = await client.getAdAccount(String(args.adAccountId));
        const currency = String(args.currency ?? account.currency ?? "USD").toUpperCase();
        const page = await client.budgetPricing({
          account: String(args.adAccountId),
          campaignType: String(args.campaignType),
          bidType: String(args.bidType),
          matchType: String(args.matchType ?? "EXACT"),
          targetingCriteria: serialiseTargetingCriteria(criteria),
          currency,
          countryCode: args.countryCode as string | undefined,
          objectiveType: args.objectiveType as string | undefined,
          optimizationTargetType: args.optimizationTargetType as string | undefined,
          ...(args.dailyBudget
            ? { dailyBudget: { amount: Number(args.dailyBudget), currencyCode: currency } }
            : {}),
        });
        const first = (page.elements ?? [])[0] ?? {};
        return ok({
          currency,
          suggestedBid: (first as Record<string, unknown>).suggestedBid,
          bidLimits: (first as Record<string, unknown>).bidLimits,
          dailyBudgetLimits: (first as Record<string, unknown>).dailyBudgetLimits,
          note: "The suggestion is anchored on the daily budget passed in. Without one LinkedIn answers for its own default, which is rarely the budget you plan to run.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_supply_forecast",
    "Forecast impressions, clicks, spend and reach for a LinkedIn audience over a future window. " +
      "The forecast is a simulation of the auction, not a commitment, and it needs a location in " +
      "the targeting to answer at all.",
    {
      adAccountId: adAccountIdSchema,
      campaignType: z.enum(["SPONSORED_UPDATES", "SPONSORED_INMAILS", "DYNAMIC"]),
      startDate: dateSchema.describe("Must be today or later. LinkedIn refuses a forecast that starts in the past."),
      endDate: dateSchema,
      targetingCriteria: targetingSchema.optional(),
      fromCampaignId: z.string().optional().describe("Reuse the targeting of an existing campaign."),
      dailyBudget: z.number().positive().optional().describe("Required unless totalBudget is given."),
      totalBudget: z.number().positive().optional().describe("Required unless dailyBudget is given."),
      bidAmount: z.number().positive().optional().describe("Bid to simulate. Required for a manual bidding forecast."),
      bidType: z.enum(["CPM", "CPC", "CPV"]).optional(),
      optimizationTarget: z.string().optional().describe("Set this for an auto bidding forecast instead of a bid."),
      enableAudienceNetwork: z.boolean().optional(),
      enableAudienceExpansion: z.boolean().optional(),
    },
    async (a) => {
      const args = a as Record<string, unknown>;
      try {
        if (!args.dailyBudget && !args.totalBudget) {
          throw new LinkedInMcpError("A forecast needs either dailyBudget or totalBudget.", 400);
        }
        const criteria = await resolveCriteria(client, args);
        const account = await client.getAdAccount(String(args.adAccountId));
        const currency = String(account.currency ?? "USD").toUpperCase();
        const start = Date.parse(`${args.startDate}T00:00:00Z`);
        const end = Date.parse(`${args.endDate}T00:00:00Z`);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
          throw new LinkedInMcpError("endDate has to be after startDate.", 400);
        }

        const params: Record<string, string | number> = {
          q: "criteriaV2",
          account: encodeURIComponent(accountUrn(String(args.adAccountId))),
          campaignType: String(args.campaignType),
          timeRange: `(start:${start},end:${end})`,
          targetingCriteria: serialiseTargetingCriteria(criteria),
        };
        if (args.dailyBudget) params.dailyBudget = `(amount:${Number(args.dailyBudget)},currencyCode:${currency})`;
        if (args.totalBudget) params.totalBudget = `(amount:${Number(args.totalBudget)},currencyCode:${currency})`;
        if (args.bidAmount) {
          params.competingBid = `(bidType:${String(args.bidType ?? "CPM")},bidPrice:(currencyCode:${currency},amount:${Number(args.bidAmount)}))`;
        }
        if (args.optimizationTarget) params.optimizationTarget = String(args.optimizationTarget);
        if (args.enableAudienceNetwork !== undefined) params.enableAudienceNetwork = String(args.enableAudienceNetwork);
        if (args.enableAudienceExpansion !== undefined) params.enableAudienceExpansion = String(args.enableAudienceExpansion);

        const page = await client.readEndpoint<{ elements?: Record<string, unknown>[] }>(
          "/adSupplyForecasts",
          params,
        );
        return ok({
          currency,
          forecasts: page.elements ?? [],
          count: page.elements?.length ?? 0,
          reading:
            "Each element is one metric at one granularity, with a low and high range around the central value. Daily spend is capped at 1.2 times the daily budget, and a total budget can make later days forecast as zero once it runs out.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_audiences",
    "List the matched audiences of a LinkedIn ad account: uploaded lists, website retargeting " +
      "and engagement segments, with their size and processing state. Read only, nothing is " +
      "uploaded or changed.",
    {
      adAccountId: adAccountIdSchema,
      kind: z.enum(["segments", "dmpSegments", "both"]).optional().describe("Defaults to both."),
      pageSize: z.number().int().min(1).max(500).optional(),
    },
    async (a) => {
      const { adAccountId, kind, pageSize } = a as { adAccountId: string; kind?: string; pageSize?: number };
      try {
        const account = accountUrn(adAccountId);
        const which = kind ?? "both";
        const out: Record<string, unknown> = {};
        const notes: string[] = [];

        if (which === "segments" || which === "both") {
          try {
            const page = await client.readEndpoint<{ elements?: unknown[] }>("/adSegments", {
              q: "accounts",
              accounts: urnList([account]),
              count: pageSize ?? 100,
            });
            out.adSegments = page.elements ?? [];
          } catch (error) {
            notes.push(`adSegments: ${errorMessage(error)}`);
          }
        }
        if (which === "dmpSegments" || which === "both") {
          try {
            const page = await client.readEndpoint<{ elements?: unknown[] }>("/dmpSegments", {
              q: "account",
              account: encodeURIComponent(account),
              count: pageSize ?? 100,
            });
            out.dmpSegments = page.elements ?? [];
          } catch (error) {
            notes.push(`dmpSegments: ${errorMessage(error)}`);
          }
        }

        return ok({
          ...out,
          notes: notes.length > 0 ? notes : undefined,
          note: "A matched audience under the LinkedIn minimum is not targetable, and a list still processing reports a size that will move.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_conversions",
    "Read the conversion rules of a LinkedIn ad account and which campaigns are attached to each " +
      "one. A campaign optimising for conversions with no rule attached optimises for nothing.",
    {
      adAccountId: adAccountIdSchema,
      campaignId: z.string().optional().describe("Also list the conversions attached to this campaign."),
    },
    async (a) => {
      const { adAccountId, campaignId } = a as { adAccountId: string; campaignId?: string };
      try {
        const notes: string[] = [];
        let conversions: unknown[] = [];
        try {
          const page = await client.readEndpoint<{ elements?: unknown[] }>("/conversions", {
            q: "account",
            account: encodeURIComponent(accountUrn(adAccountId)),
            count: 200,
          });
          conversions = page.elements ?? [];
        } catch (error) {
          notes.push(`conversions: ${errorMessage(error)}`);
        }

        let campaignConversions: unknown[] | undefined;
        if (campaignId) {
          try {
            const page = await client.readEndpoint<{ elements?: unknown[] }>("/campaignConversions", {
              q: "campaign",
              campaign: encodeURIComponent(campaignUrn(campaignId)),
            });
            campaignConversions = page.elements ?? [];
          } catch (error) {
            notes.push(`campaignConversions: ${errorMessage(error)}`);
          }
        }

        return ok({
          conversions,
          campaignConversions,
          notes: notes.length > 0 ? notes : undefined,
          note: "Conversion tracking needs the LinkedIn Insight Tag or the Conversions API. A rule that never fired reports zero the same way a broken tag does.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_lead_forms",
    "Read the lead gen form definitions of a LinkedIn ad account: their name, state and the " +
      "questions they ask. Form answers and the leads themselves are not exposed by this gateway.",
    {
      adAccountId: adAccountIdSchema,
      pageSize: z.number().int().min(1).max(500).optional(),
    },
    async (a) => {
      const { adAccountId, pageSize } = a as { adAccountId: string; pageSize?: number };
      try {
        const page = await client.readEndpoint<{ elements?: unknown[] }>("/leadForms", {
          q: "owner",
          owner: `(sponsoredAccount:${encodeURIComponent(accountUrn(adAccountId))})`,
          count: pageSize ?? 100,
        });
        return ok({
          leadForms: page.elements ?? [],
          count: page.elements?.length ?? 0,
          privacy: "Definitions only. This gateway exposes no tool that returns submitted lead data.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_experiments",
    "Read LinkedIn ad experiments and brand lift tests for an account, with their results when " +
      "LinkedIn has computed them. A lift test that has not reached significance reports a result " +
      "that should not be acted on.",
    {
      adAccountId: adAccountIdSchema,
      kind: z.enum(["experiments", "liftTests", "both"]).optional().describe("Defaults to both."),
    },
    async (a) => {
      const { adAccountId, kind } = a as { adAccountId: string; kind?: string };
      try {
        const account = accountUrn(adAccountId);
        const which = kind ?? "both";
        const out: Record<string, unknown> = {};
        const notes: string[] = [];

        if (which === "experiments" || which === "both") {
          try {
            const page = await client.readEndpoint<{ elements?: unknown[] }>("/adExperiments", {
              q: "account",
              account: encodeURIComponent(account),
            });
            out.experiments = page.elements ?? [];
          } catch (error) {
            notes.push(`adExperiments: ${errorMessage(error)}`);
          }
        }
        if (which === "liftTests" || which === "both") {
          try {
            const page = await client.readEndpoint<{ elements?: unknown[] }>("/adLiftTests", {
              q: "account",
              account: encodeURIComponent(account),
            });
            out.liftTests = page.elements ?? [];
          } catch (error) {
            notes.push(`adLiftTests: ${errorMessage(error)}`);
          }
        }

        return ok({
          ...out,
          notes: notes.length > 0 ? notes : undefined,
          note: "Brand lift tests are provisioned by LinkedIn rather than through the API, so an empty list means none was set up on this account.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_organization_pages",
    "Read the LinkedIn Pages the authenticated member administers, with follower and page " +
      "statistics when the permissions allow it. This is the organic side of the same brand the " +
      "ads point at.",
    {
      organizationId: z.string().optional().describe("Organization ID or URN. Without it the tool lists the pages the member administers."),
      includeStatistics: z.boolean().optional().describe("Also read follower and page statistics. Needs an organizationId."),
    },
    async (a) => {
      const { organizationId, includeStatistics } = a as { organizationId?: string; includeStatistics?: boolean };
      try {
        const notes: string[] = [];
        const out: Record<string, unknown> = {};

        if (!organizationId) {
          try {
            const page = await client.readEndpoint<{ elements?: unknown[] }>("/organizationAcls", {
              q: "roleAssignee",
              role: "ADMINISTRATOR",
              state: "APPROVED",
              count: 100,
            });
            out.administeredPages = page.elements ?? [];
          } catch (error) {
            notes.push(`organizationAcls: ${errorMessage(error)}`);
          }
        } else {
          const id = String(organizationId).replace(/^urn:li:organization:/, "");
          try {
            out.organization = await client.readEndpoint(`/organizations/${id}`, {});
          } catch (error) {
            notes.push(`organizations: ${errorMessage(error)}`);
          }
          if (includeStatistics) {
            try {
              out.followerStatistics = await client.readEndpoint("/organizationalEntityFollowerStatistics", {
                q: "organizationalEntity",
                organizationalEntity: encodeURIComponent(`urn:li:organization:${id}`),
              });
            } catch (error) {
              notes.push(`followerStatistics: ${errorMessage(error)}`);
            }
          }
        }

        return ok({
          ...out,
          notes: notes.length > 0 ? notes : undefined,
          note: "Page data needs the r_organization_admin or r_organization_social scope, which is separate from the advertising scopes.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_resolve_urns",
    "Turn LinkedIn URNs into readable names. Reporting pivots and targeting criteria return URNs " +
      "and nothing else, so a report by industry or by company is unreadable until it goes " +
      "through here.",
    {
      urns: z.array(z.string()).min(1).max(500).describe("URNs to resolve, for example urn:li:industry:96 or urn:li:geo:105015875."),
      language: z.string().length(2).optional(),
      country: z.string().length(2).optional(),
    },
    async (a) => {
      const { urns, language, country } = a as { urns: string[]; language?: string; country?: string };
      try {
        const resolved: Record<string, string> = {};
        for (let i = 0; i < urns.length; i += 100) {
          const page = await client.targetingEntities({
            finder: "urns",
            urns: urns.slice(i, i + 100),
            locale: {
              language: String(language ?? "en").toLowerCase(),
              country: String(country ?? "US").toUpperCase(),
            },
          });
          for (const entity of page.elements ?? []) {
            const urn = typeof entity.urn === "string" ? entity.urn : undefined;
            const name = typeof entity.name === "string" ? entity.name : undefined;
            if (urn && name) resolved[urn] = name;
          }
        }
        const unresolved = urns.filter((u) => !resolved[u]);
        return ok({
          resolved,
          unresolved,
          note: unresolved.length > 0
            ? "An unresolved URN is usually an entity type the targeting taxonomy does not cover, such as a sponsored creative or a share."
            : undefined,
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_read_endpoint",
    "Call a read-only LinkedIn Marketing API resource that has no dedicated tool yet. The path " +
      "has to be one of the readable roots this gateway allows, and the parameters are passed " +
      "through as Rest.li, so read the LinkedIn reference before using it.",
    {
      endpoint: z.string().describe(`Relative path under /rest, for example /adPageSets. Allowed roots: ${READ_ENDPOINT_ALLOWLIST.join(", ")}.`),
      parameters: z.record(z.string(), z.union([z.string(), z.number()])).optional().describe("Query parameters, already in Rest.li form. URNs must be percent encoded."),
    },
    async (a) => {
      const { endpoint, parameters } = a as { endpoint: string; parameters?: Record<string, string | number> };
      try {
        const data = await client.readEndpoint(endpoint, parameters ?? {});
        return ok({ endpoint, data });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function countBy(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const value of values) out[value] = (out[value] ?? 0) + 1;
  return out;
}

const resolveNames_ = resolveNames;

async function resolveCriteria(
  client: LinkedInClient,
  args: Record<string, unknown>,
): Promise<TargetingCriteriaInput> {
  if (args.targetingCriteria) return args.targetingCriteria as TargetingCriteriaInput;
  if (args.fromCampaignId) {
    if (!args.adAccountId) {
      throw new LinkedInMcpError("fromCampaignId needs adAccountId, because campaigns are read under their account.", 400);
    }
    const page = await client.searchCampaigns(String(args.adAccountId), { pageSize: 200 });
    const id = String(args.fromCampaignId).replace(/^urn:li:sponsoredCampaign:/, "");
    const campaign = (page.elements ?? []).find((c) => String(c.id) === id);
    if (!campaign) {
      throw new LinkedInMcpError(
        `Campaign ${id} was not found in account ${accountId(String(args.adAccountId))}.`,
        404,
      );
    }
    const criteria = targetingFromCampaign(campaign.targetingCriteria);
    if (!criteria) {
      throw new LinkedInMcpError(`Campaign ${id} has no readable targeting criteria to reuse.`, 400);
    }
    return criteria;
  }
  throw new LinkedInMcpError("Provide either targetingCriteria or fromCampaignId.", 400);
}

function collectUrns(value: unknown, depth = 0): string[] {
  if (depth > 8) return [];
  if (typeof value === "string") return value.startsWith("urn:li:") && !value.includes("adTargetingFacet") ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((v) => collectUrns(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap((v) => collectUrns(v, depth + 1));
  }
  return [];
}

function describeTargeting(
  criteria: unknown,
  names: Record<string, string>,
): { include: Record<string, string[]>[]; exclude?: Record<string, string[]> } | undefined {
  const parsed = targetingFromCampaign(criteria);
  if (!parsed) return undefined;
  const label = (urn: string) => names[urn] ?? urn;
  const readable = (group: Record<string, string[]>) =>
    Object.fromEntries(
      Object.entries(group).map(([facet, values]) => [
        facet.replace(/^urn:li:adTargetingFacet:/, ""),
        values.map(label),
      ]),
    );
  return {
    include: parsed.include!.map(readable),
    ...(parsed.exclude ? { exclude: readable(parsed.exclude) } : {}),
  };
}

export { accountUrn, campaignGroupUrn };

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { LinkedInConfig } from "../../config.js";
import { formatMcpToolError, LinkedInMcpError } from "../../core/errors.js";
import {
  accountId,
  accountUrn,
  campaignUrn,
  campaignGroupUrn,
  creativeUrn,
  LinkedInClient,
  urnId,
} from "./client.js";
import { applyCalculated } from "./calculated-metrics.js";
import { checkCompatibility } from "./compatibility-rules.js";
import { LINKEDIN_DIMENSION_CATALOG, LINKEDIN_PIVOTS } from "./catalog/dimensions.js";
import { LINKEDIN_METRIC_CATALOG } from "./catalog/metrics.js";
import { dayCountOf, missingFieldNote, parseDate, planQuery, resolvePivot } from "./query-planner.js";
import type { LinkedInAnalyticsRow, LinkedInCampaign, LinkedInCreative } from "./types.js";

export const CAMPAIGN_STATUSES = ["ACTIVE", "PAUSED", "ARCHIVED", "COMPLETED", "CANCELED", "DRAFT", "PENDING_DELETION", "REMOVED"] as const;
export const GROUP_STATUSES = ["ACTIVE", "PAUSED", "ARCHIVED", "CANCELED", "DRAFT", "PENDING_DELETION", "REMOVED"] as const;
export const CREATIVE_STATUSES = ["ACTIVE", "PAUSED", "DRAFT", "ARCHIVED", "CANCELED", "PENDING_DELETION", "REMOVED"] as const;
const CAMPAIGN_TYPES = ["TEXT_AD", "SPONSORED_UPDATES", "SPONSORED_INMAILS", "DYNAMIC"] as const;
const GRANULARITY = ["ALL", "DAILY", "MONTHLY", "YEARLY"] as const;

const adAccountIdSchema = z
  .string()
  .describe("LinkedIn sponsored ad account, as the bare numeric ID or the full urn:li:sponsoredAccount URN.");

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function registerLinkedInTools(server: McpServer, config: LinkedInConfig): void {
  const client = new LinkedInClient(config);

  server.tool(
    "linkedin_health_check",
    "Read-only LinkedIn Ads health check. Confirms the token works, lists the ad accounts it can " +
      "reach, checks the reporting endpoint and reports the API version header in use, without " +
      "ever returning the token itself.",
    {
      adAccountId: adAccountIdSchema.optional().describe("Optional account to probe in addition to the account list."),
    },
    async (a) => {
      const { adAccountId } = a as { adAccountId?: string };
      try {
        const selected = adAccountId ?? config.defaultAdAccountId;
        const checks: { name: string; status: "ok" | "warning" | "error"; detail: string }[] = [];
        const actions: string[] = [];

        checks.push({
          name: "credentials_configured",
          status: config.accessToken || (config.refreshToken && config.clientId && config.clientSecret) ? "ok" : "error",
          detail: "Presence checked only. No credential value is ever returned by a tool.",
        });
        checks.push({
          name: "api_version",
          status: "ok",
          detail: `Requests send LinkedIn-Version: ${client.apiVersion}. LinkedIn supports each version for at least a year and refuses unversioned calls.`,
        });

        let accounts: { id?: number; name?: string; status?: string; currency?: string; test?: boolean }[] = [];
        try {
          const page = await client.searchAdAccounts({ pageSize: 100 });
          accounts = page.elements ?? [];
          checks.push({
            name: "list_ad_accounts",
            status: accounts.length > 0 ? "ok" : "warning",
            detail: `${accounts.length} ad account(s) reachable with these credentials.`,
          });
          if (accounts.length === 0) {
            actions.push(
              "Give the authenticated member a role on at least one ad account in LinkedIn Campaign Manager. The Advertising API on the Development tier only reaches accounts the member is on.",
            );
          }
        } catch (error) {
          checks.push({ name: "list_ad_accounts", status: "error", detail: errorMessage(error) });
          actions.push("Check that the app has the r_ads scope and that the Advertising API product is approved.");
          return ok({ status: "error", checks, actions, apiVersion: client.apiVersion });
        }

        const probe = selected ?? (accounts[0]?.id !== undefined ? String(accounts[0].id) : undefined);
        if (probe) {
          try {
            await client.analytics({
              pivot: "ACCOUNT",
              dateRange: { start: startOfWindow(7) },
              timeGranularity: "ALL",
              fields: ["impressions", "clicks", "costInLocalCurrency", "dateRange", "pivotValues"],
              accounts: [probe],
            });
            checks.push({ name: "ad_analytics", status: "ok", detail: `adAnalytics readable for account ${accountId(probe)}.` });
          } catch (error) {
            checks.push({ name: "ad_analytics", status: "warning", detail: errorMessage(error) });
            actions.push("Reporting needs the r_ads_reporting scope in addition to r_ads.");
          }
        } else {
          checks.push({ name: "ad_analytics", status: "warning", detail: "Skipped: no ad account to probe." });
        }

        const status = checks.some((c) => c.status === "error")
          ? "error"
          : checks.some((c) => c.status === "warning")
            ? "warning"
            : "ok";

        return ok({
          status,
          apiVersion: client.apiVersion,
          accounts: accounts.map((account) => ({
            id: account.id,
            name: account.name,
            status: account.status,
            currency: account.currency,
            test: account.test,
          })),
          checks,
          actions,
          tokenExposure: "No token value is returned by any tool on this source.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_list_ad_accounts",
    "List the LinkedIn sponsored ad accounts the authenticated member can reach, with currency, " +
      "status and serving status. Test accounts are excluded unless asked for.",
    {
      status: z.array(z.enum(["ACTIVE", "DRAFT", "CANCELED", "PENDING_DELETION", "REMOVED"])).optional(),
      includeTestAccounts: z.boolean().optional().describe("Test accounts never serve and never report. Off by default."),
      pageSize: z.number().int().min(1).max(100).optional(),
      pageToken: z.string().optional().describe("nextPageToken from a previous call."),
    },
    async (a) => {
      const { status, includeTestAccounts, pageSize, pageToken } = a as {
        status?: string[];
        includeTestAccounts?: boolean;
        pageSize?: number;
        pageToken?: string;
      };
      try {
        const page = await client.searchAdAccounts({
          status,
          test: includeTestAccounts ? undefined : false,
          pageSize,
          pageToken,
        });
        return ok({
          accounts: (page.elements ?? []).map((account) => ({
            id: account.id,
            urn: account.id === undefined ? undefined : accountUrn(String(account.id)),
            name: account.name,
            currency: account.currency,
            status: account.status,
            type: account.type,
            test: account.test,
            servingStatuses: account.servingStatuses,
            reference: account.reference,
          })),
          count: page.elements?.length ?? 0,
          nextPageToken: page.metadata?.nextPageToken ?? null,
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_account_details",
    "Read one LinkedIn ad account in full, with the members who hold a role on it. Roles decide " +
      "what the connection can do, so a read that fails on one account and works on another is " +
      "usually a role, not a scope.",
    {
      adAccountId: adAccountIdSchema,
      includeUsers: z.boolean().optional().describe("Also list the account users and their roles. On by default."),
    },
    async (a) => {
      const { adAccountId, includeUsers } = a as { adAccountId: string; includeUsers?: boolean };
      try {
        const account = await client.getAdAccount(adAccountId);
        let users: unknown[] | undefined;
        let usersNote: string | undefined;
        if (includeUsers !== false) {
          try {
            const page = await client.getAdAccountUsers(adAccountId);
            users = (page.elements ?? []).map((user) => ({
              user: user.user,
              role: user.role,
              account: user.account,
            }));
          } catch (error) {
            usersNote = `Account users could not be read: ${errorMessage(error)}`;
          }
        }
        return ok({
          account: {
            id: account.id,
            urn: accountUrn(adAccountId),
            name: account.name,
            currency: account.currency,
            status: account.status,
            type: account.type,
            test: account.test,
            reference: account.reference,
            servingStatuses: account.servingStatuses,
            servingStatusMeaning:
              account.test === true ? "Test account: never serves or incurs advertising charges, regardless of native RUNNABLE status." :
              (account.servingStatuses ?? []).length === 1 && account.servingStatuses?.[0] === "RUNNABLE"
                ? "The account itself is eligible to serve."
                : "The account is not eligible to serve. Each value names one reason, and every one of them has to clear before ads run.",
          },
          users,
          usersNote,
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_campaign_groups",
    "List campaign groups in a LinkedIn ad account, with budget, schedule and serving status. " +
      "On LinkedIn the campaign group is where a shared budget and a bid strategy live, so it is " +
      "the level that explains why sibling campaigns stopped together.",
    {
      adAccountId: adAccountIdSchema,
      status: z.array(z.enum(GROUP_STATUSES)).optional(),
      name: z.array(z.string()).optional().describe("Exact campaign group names to match."),
      pageSize: z.number().int().min(1).max(100).optional(),
      pageToken: z.string().optional(),
    },
    async (a) => {
      const { adAccountId, status, name, pageSize, pageToken } = a as {
        adAccountId: string;
        status?: string[];
        name?: string[];
        pageSize?: number;
        pageToken?: string;
      };
      try {
        const page = await client.searchCampaignGroups(adAccountId, {
          status,
          name,
          pageSize,
          pageToken,
        });
        return ok({
          campaignGroups: (page.elements ?? []).map((group) => ({
            id: group.id,
            urn: group.id === undefined ? undefined : campaignGroupUrn(String(group.id)),
            name: group.name,
            status: group.status,
            objectiveType: group.objectiveType,
            backfilled: group.backfilled,
            defaultGroup: group.backfilled === true,
            runSchedule: humanSchedule(group.runSchedule),
            totalBudget: group.totalBudget,
            dailyBudget: group.dailyBudget,
            budgetOptimization: group.budgetOptimization,
            allowedCampaignTypes: group.allowedCampaignTypes,
            servingStatuses: group.servingStatuses,
          })),
          count: page.elements?.length ?? 0,
          nextPageToken: page.metadata?.nextPageToken ?? null,
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_campaigns",
    "List campaigns in a LinkedIn ad account with status, objective, format, bid strategy, budget " +
      "and schedule. On LinkedIn the campaign holds the targeting and the bid, and the creatives " +
      "under it are the ads.",
    {
      adAccountId: adAccountIdSchema,
      status: z.array(z.enum(CAMPAIGN_STATUSES)).optional(),
      type: z.array(z.enum(CAMPAIGN_TYPES)).optional(),
      name: z.array(z.string()).optional().describe("Exact campaign names to match."),
      campaignGroupId: z.string().optional().describe("Keep only campaigns in this campaign group."),
      includeTargeting: z.boolean().optional().describe("Return the raw targetingCriteria object. Off by default because it is verbose."),
      pageSize: z.number().int().min(1).max(100).optional(),
      pageToken: z.string().optional(),
    },
    async (a) => {
      const { adAccountId, status, type, name, campaignGroupId, includeTargeting, pageSize, pageToken } = a as {
        adAccountId: string;
        status?: string[];
        type?: string[];
        name?: string[];
        campaignGroupId?: string;
        includeTargeting?: boolean;
        pageSize?: number;
        pageToken?: string;
      };
      try {
        const page = await client.searchCampaigns(adAccountId, {
          status,
          type,
          name,
          pageSize,
          pageToken,
        });
        let campaigns = page.elements ?? [];
        if (campaignGroupId) {
          const wanted = campaignGroupUrn(campaignGroupId);
          campaigns = campaigns.filter((c) => c.campaignGroup === wanted);
        }
        return ok({
          campaigns: campaigns.map((campaign) => summariseCampaign(campaign, includeTargeting === true)),
          count: campaigns.length,
          nextPageToken: page.metadata?.nextPageToken ?? null,
          ...(campaignGroupId
            ? { note: "campaignGroupId is applied to the returned page, so paginate until nextPageToken is null before concluding a group is empty." }
            : {}),
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_creatives",
    "List the creatives of a LinkedIn ad account, optionally for given campaigns. A creative is " +
      "the ad itself, and it carries its own intended status, its review verdict and the reasons " +
      "it is being held back.",
    {
      adAccountId: adAccountIdSchema,
      campaignIds: z.array(z.string()).optional().describe("Sponsored campaign IDs or URNs."),
      intendedStatuses: z.array(z.enum(CREATIVE_STATUSES)).optional(),
      includeContent: z.boolean().optional().describe("Return the raw content object of each creative. Off by default."),
      pageSize: z.number().int().min(1).max(100).optional(),
      pageToken: z.string().optional(),
    },
    async (a) => {
      const { adAccountId, campaignIds, intendedStatuses, includeContent, pageSize, pageToken } = a as {
        adAccountId: string;
        campaignIds?: string[];
        intendedStatuses?: string[];
        includeContent?: boolean;
        pageSize?: number;
        pageToken?: string;
      };
      try {
        const page = await client.searchCreatives(adAccountId, {
          campaigns: campaignIds,
          intendedStatuses,
          pageSize,
          pageToken,
        });
        return ok({
          creatives: (page.elements ?? []).map((creative) => summariseCreative(creative, includeContent === true)),
          count: page.elements?.length ?? 0,
          nextPageToken: page.metadata?.nextPageToken ?? null,
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_insights",
    "Run a LinkedIn Ads report grouped by one pivot. This is the analytics finder: one pivot, any " +
      "granularity, and up to 20 fields including dateRange and pivotValues. Ratios such as CTR, " +
      "CPC and CPM do not exist in the API and are computed here from the raw terms.",
    {
      adAccountId: adAccountIdSchema.optional().describe("Report on a whole account. Provide this, campaignIds, campaignGroupIds or creativeIds."),
      campaignIds: z.array(z.string()).optional(),
      campaignGroupIds: z.array(z.string()).optional(),
      creativeIds: z.array(z.string()).optional(),
      pivot: z.string().optional().describe(`Grouping. Defaults to CAMPAIGN. One of: ${LINKEDIN_PIVOTS.join(", ")}.`),
      startDate: dateSchema.describe("Inclusive start, YYYY-MM-DD."),
      endDate: dateSchema.optional().describe("Inclusive end, YYYY-MM-DD. Defaults to today."),
      timeGranularity: z.enum(GRANULARITY).optional().describe("Defaults to ALL, one row for the whole range."),
      metrics: z.array(z.string()).optional().describe("Metric keys from linkedin://metrics. Defaults to spend, impressions, clicks and the ratios."),
      campaignType: z.enum(CAMPAIGN_TYPES).optional(),
      sortField: z.enum(["COST_IN_LOCAL_CURRENCY", "IMPRESSIONS", "CLICKS", "ONE_CLICK_LEADS", "OPENS", "SENDS", "EXTERNAL_WEBSITE_CONVERSIONS"]).optional(),
      sortOrder: z.enum(["ASCENDING", "DESCENDING"]).optional(),
    },
    async (a) => {
      const args = a as Record<string, unknown>;
      try {
        const scope = requireScope(args);
        const plan = planQuery({
          pivots: [String(args.pivot ?? "CAMPAIGN")],
          metrics: (args.metrics as string[] | undefined) ?? DEFAULT_METRICS,
          startDate: String(args.startDate),
          endDate: args.endDate as string | undefined,
          timeGranularity: args.timeGranularity as string | undefined,
        });

        const page = await client.analytics({
          pivot: plan.pivots[0],
          dateRange: plan.dateRange,
          timeGranularity: plan.timeGranularity,
          fields: plan.fields,
          ...scope,
          campaignType: args.campaignType as string | undefined,
          sortField: args.sortField as string | undefined,
          sortOrder: args.sortOrder as string | undefined,
        });

        return ok(shapeReport(page.elements ?? [], plan));
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_run_statistics_report",
    "Run a LinkedIn Ads report grouped by up to three pivots at once. This is the statistics " +
      "finder, the only way to cross campaign with device, or campaign group with serving " +
      "location, in a single request.",
    {
      adAccountId: adAccountIdSchema.optional(),
      campaignIds: z.array(z.string()).optional(),
      campaignGroupIds: z.array(z.string()).optional(),
      creativeIds: z.array(z.string()).optional(),
      pivots: z.array(z.string()).min(1).max(3).describe("One to three pivots. Order decides the order of pivotValues."),
      startDate: dateSchema,
      endDate: dateSchema.optional(),
      timeGranularity: z.enum(GRANULARITY).optional(),
      metrics: z.array(z.string()).optional(),
      campaignType: z.enum(CAMPAIGN_TYPES).optional(),
      objectiveType: z.enum(["LEAD_GENERATION", "CREATIVE_ENGAGEMENT", "WEBSITE_TRAFFIC", "VIDEO_VIEW", "BRAND_AWARENESS", "WEBSITE_CONVERSION", "WEBSITE_VISIT", "ENGAGEMENT", "JOB_APPLICANT"]).optional(),
    },
    async (a) => {
      const args = a as Record<string, unknown>;
      try {
        const scope = requireScope(args);
        const plan = planQuery({
          pivots: args.pivots as string[],
          metrics: (args.metrics as string[] | undefined) ?? DEFAULT_METRICS,
          startDate: String(args.startDate),
          endDate: args.endDate as string | undefined,
          timeGranularity: args.timeGranularity as string | undefined,
        });

        const page = await client.analytics({
          pivots: plan.pivots,
          dateRange: plan.dateRange,
          timeGranularity: plan.timeGranularity,
          fields: plan.fields,
          ...scope,
          campaignType: args.campaignType as string | undefined,
          objectiveType: args.objectiveType as string | undefined,
        });

        return ok({
          ...shapeReport(page.elements ?? [], plan),
          pivotOrder: plan.pivots,
          pivotValuesNote: "pivotValues holds one URN per pivot, in the order of pivotOrder.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_demographics",
    "Break LinkedIn delivery down by professional demographics: company, company size, industry, " +
      "seniority, job title, job function or location. These are the numbers LinkedIn is bought " +
      "for, and they come with limits the tool states alongside the rows.",
    {
      adAccountId: adAccountIdSchema.optional(),
      campaignIds: z.array(z.string()).optional(),
      campaignGroupIds: z.array(z.string()).optional(),
      breakdown: z
        .enum(["MEMBER_COMPANY", "MEMBER_COMPANY_SIZE", "MEMBER_INDUSTRY", "MEMBER_SENIORITY", "MEMBER_JOB_TITLE", "MEMBER_JOB_FUNCTION", "MEMBER_COUNTRY_V2", "MEMBER_REGION_V2", "MEMBER_COUNTY"])
        .describe("Which professional demographic to group by."),
      startDate: dateSchema,
      endDate: dateSchema.optional(),
      metrics: z.array(z.string()).optional().describe("Defaults to spend, impressions, clicks and CTR. Conversion value, carousel and reach fields are not available here."),
      resolveNames: z.boolean().optional().describe("Resolve the returned URNs to readable names. On by default."),
      limit: z.number().int().min(1).max(200).optional().describe("Keep only the top rows by impressions. Defaults to 50."),
    },
    async (a) => {
      const args = a as Record<string, unknown>;
      try {
        const scope = requireScope(args);
        const plan = planQuery({
          pivots: [String(args.breakdown)],
          metrics: (args.metrics as string[] | undefined) ?? ["costInLocalCurrency", "impressions", "clicks", "ctr"],
          startDate: String(args.startDate),
          endDate: args.endDate as string | undefined,
          timeGranularity: "ALL",
        });

        const page = await client.analytics({
          pivot: plan.pivots[0],
          dateRange: plan.dateRange,
          timeGranularity: "ALL",
          fields: plan.fields,
          ...scope,
        });

        const limit = Number(args.limit ?? 50);
        let rows = applyCalculated(page.elements ?? [], plan.calculated);
        rows = rows
          .slice()
          .sort((x, y) => Number(y.impressions ?? 0) - Number(x.impressions ?? 0))
          .slice(0, limit);

        let names: Record<string, string> | undefined;
        if (args.resolveNames !== false && rows.length > 0) {
          names = await resolveNames(client, rows.flatMap((r) => r.pivotValues ?? []));
        }

        return ok({
          breakdown: plan.pivots[0],
          rows: rows.map((row) => ({
            ...row,
            label: names ? (row.pivotValues ?? []).map((u) => names?.[u] ?? u).join(" / ") : undefined,
          })),
          returned: rows.length,
          truncatedTo: limit,
          caveats: [
            "LinkedIn returns the top 100 demographic values per creative per day, so the tail is missing rather than empty.",
            "Values with fewer than 3 events are dropped to protect member privacy.",
            "These numbers are approximate by design, and can lag performance data by 12 to 24 hours.",
            "Demographic data is retained for 2 years, against 10 years for performance data.",
          ],
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_validate_query",
    "Check a pivot and metric combination against the LinkedIn reporting rules before spending a " +
      "call on it. Returns the fields that would actually be sent, the ones LinkedIn would drop, " +
      "and the twenty field ceiling.",
    {
      pivots: z.array(z.string()).min(1).max(3),
      metrics: z.array(z.string()).min(1),
      startDate: dateSchema.optional(),
      endDate: dateSchema.optional(),
      timeGranularity: z.enum(GRANULARITY).optional(),
    },
    async (a) => {
      const args = a as Record<string, unknown>;
      try {
        const start = (args.startDate as string | undefined) ?? isoDate(startOfWindow(30));
        try {
          const plan = planQuery({
            pivots: args.pivots as string[],
            metrics: args.metrics as string[],
            startDate: start,
            endDate: args.endDate as string | undefined,
            timeGranularity: args.timeGranularity as string | undefined,
          });
          return ok({
            valid: true,
            pivots: plan.pivots,
            fieldsSentToLinkedIn: plan.fields,
            fieldCount: plan.fields.length,
            fieldCeiling: 20,
            computedByGateway: plan.calculated,
            warnings: plan.issues.filter((i) => i.severity === "warning"),
          });
        } catch (error) {
          const pivots = (args.pivots as string[]).map((p) => {
            try {
              return resolvePivot(p);
            } catch {
              return p;
            }
          });
          return ok({
            valid: false,
            reason: errorMessage(error),
            pivots,
            issues: checkCompatibility(pivots, args.metrics as string[], {
              timeGranularity: args.timeGranularity as string | undefined,
              dayCount: args.endDate
                ? dayCountOf({ start: parseDate(start), end: parseDate(String(args.endDate)) })
                : undefined,
            }),
          });
        }
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );

  server.tool(
    "linkedin_get_delivery_status",
    "Explain why LinkedIn ads are or are not serving, from the account down to the creative. " +
      "LinkedIn keeps a user status and a system serving status side by side, and it is almost " +
      "always the second one that says why nothing is running.",
    {
      adAccountId: adAccountIdSchema,
      campaignIds: z.array(z.string()).optional().describe("Limit the campaign and creative scan to these campaigns."),
      includeCreatives: z.boolean().optional().describe("Also scan creatives. On by default."),
    },
    async (a) => {
      const { adAccountId, campaignIds, includeCreatives } = a as {
        adAccountId: string;
        campaignIds?: string[];
        includeCreatives?: boolean;
      };
      try {
        const account = await client.getAdAccount(adAccountId);
        const [groups, campaigns] = await Promise.all([
          client.searchCampaignGroups(adAccountId, { pageSize: 100 }),
          client.searchCampaigns(adAccountId, { pageSize: 100 }),
        ]);

        const wanted = campaignIds?.map((id) => String(urnId(campaignUrn(id))));
        const scopedCampaigns = (campaigns.elements ?? []).filter(
          (c) => !wanted || wanted.includes(String(c.id)),
        );

        let creatives: LinkedInCreative[] = [];
        let creativesNote: string | undefined;
        if (includeCreatives !== false) {
          try {
            const page = await client.searchCreatives(adAccountId, {
              campaigns: campaignIds,
              pageSize: 200,
            });
            creatives = page.elements ?? [];
          } catch (error) {
            creativesNote = `Creatives could not be read: ${errorMessage(error)}`;
          }
        }

        const blocked = [
          ...(account.servingStatuses ?? []).filter((s) => s !== "RUNNABLE").map((reason) => ({ level: "account", id: account.id, name: account.name, reason })),
          ...(groups.elements ?? []).flatMap((g) =>
            (g.servingStatuses ?? []).filter((s) => s !== "RUNNABLE").map((reason) => ({ level: "campaignGroup", id: g.id, name: g.name, reason })),
          ),
          ...scopedCampaigns.flatMap((c) =>
            (c.servingStatuses ?? []).filter((s) => s !== "RUNNABLE").map((reason) => ({ level: "campaign", id: c.id, name: c.name, reason })),
          ),
          ...creatives.flatMap((c) =>
            (c.servingHoldReasons ?? []).map((reason) => ({ level: "creative", id: c.id, name: undefined, reason })),
          ),
        ];

        return ok({
          account: {
            id: account.id,
            name: account.name,
            status: account.status,
            servingStatuses: account.servingStatuses,
          },
          testAccount: account.test === true,
          serving: {
            campaignGroups: account.test === true ? 0 : (groups.elements ?? []).filter((g) => (g.servingStatuses ?? []).includes("RUNNABLE")).length,
            campaigns: account.test === true ? 0 : scopedCampaigns.filter((c) => (c.servingStatuses ?? []).includes("RUNNABLE")).length,
            creatives: account.test === true ? 0 : creatives.filter((c) => c.isServing === true).length,
          },
          counted: {
            campaignGroups: groups.elements?.length ?? 0,
            campaigns: scopedCampaigns.length,
            creatives: creatives.length,
          },
          blocked,
          blockedByReason: countBy(blocked.map((b) => b.reason)),
          creativesNote,
          reading:
            account.test === true ? "Test account: no ad delivery or billing is possible. Native RUNNABLE does not establish actual serving." :
            "status is what a person set. servingStatuses and servingHoldReasons are what LinkedIn decided. Every reason listed has to clear before the ad runs, and a parent holding blocks everything under it.",
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    },
  );
}

const DEFAULT_METRICS = [
  "costInLocalCurrency",
  "impressions",
  "clicks",
  "externalWebsiteConversions",
  "ctr",
  "cpc",
  "cpm",
];

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireScope(args: Record<string, unknown>): {
  accounts?: string[];
  campaigns?: string[];
  campaignGroups?: string[];
  creatives?: string[];
} {
  const accounts = args.adAccountId ? [String(args.adAccountId)] : undefined;
  const campaigns = (args.campaignIds as string[] | undefined)?.length
    ? (args.campaignIds as string[])
    : undefined;
  const campaignGroups = (args.campaignGroupIds as string[] | undefined)?.length
    ? (args.campaignGroupIds as string[])
    : undefined;
  const creatives = (args.creativeIds as string[] | undefined)?.length
    ? (args.creativeIds as string[])
    : undefined;
  if (!accounts && !campaigns && !campaignGroups && !creatives) {
    throw new LinkedInMcpError(
      "LinkedIn reporting needs at least one entity to scope on: adAccountId, campaignIds, campaignGroupIds or creativeIds. " +
        "Without one the API returns an empty list rather than an error.",
      400,
    );
  }
  return { accounts, campaigns, campaignGroups, creatives };
}

function shapeReport(rows: LinkedInAnalyticsRow[], plan: ReturnType<typeof planQuery>) {
  const withRatios = applyCalculated(rows, plan.calculated);
  return {
    pivot: plan.pivots.length === 1 ? plan.pivots[0] : undefined,
    timeGranularity: plan.timeGranularity,
    dateRange: plan.dateRange,
    dayCount: plan.dayCount,
    rows: withRatios,
    rowCount: withRatios.length,
    computedByGateway: plan.calculated,
    warnings: plan.issues.filter((i) => i.severity === "warning"),
    notes: [
      missingFieldNote(plan.fields, withRatios),
      withRatios.length === 0
        ? "LinkedIn returns an empty list both when there is no activity and when the credentials cannot read the requested entity. Run linkedin_health_check to tell the two apart."
        : undefined,
      withRatios.length >= 15_000
        ? "LinkedIn caps a report at 15,000 rows and does not paginate adAnalytics. Narrow the date range or the pivot."
        : undefined,
    ].filter(Boolean),
  };
}

function summariseCampaign(campaign: LinkedInCampaign, includeTargeting: boolean) {
  return {
    id: campaign.id,
    urn: campaign.id === undefined ? undefined : campaignUrn(String(campaign.id)),
    name: campaign.name,
    status: campaign.status,
    type: campaign.type,
    format: campaign.format,
    objectiveType: campaign.objectiveType,
    optimizationTargetType: campaign.optimizationTargetType,
    costType: campaign.costType,
    unitCost: campaign.unitCost,
    dailyBudget: campaign.dailyBudget,
    totalBudget: campaign.totalBudget,
    pacingStrategy: campaign.pacingStrategy,
    campaignGroup: campaign.campaignGroup,
    runSchedule: humanSchedule(campaign.runSchedule),
    locale: campaign.locale,
    offsiteDeliveryEnabled: campaign.offsiteDeliveryEnabled,
    audienceExpansionEnabled: campaign.audienceExpansionEnabled,
    creativeSelection: campaign.creativeSelection,
    associatedEntity: campaign.associatedEntity,
    servingStatuses: campaign.servingStatuses,
    ...(includeTargeting ? { targetingCriteria: campaign.targetingCriteria } : {}),
  };
}

function summariseCreative(creative: LinkedInCreative, includeContent: boolean) {
  return {
    id: creative.id,
    campaign: creative.campaign,
    intendedStatus: creative.intendedStatus,
    isServing: creative.isServing,
    servingHoldReasons: creative.servingHoldReasons,
    review: creative.review,
    createdAt: creative.createdAt ? new Date(creative.createdAt).toISOString() : undefined,
    lastModifiedAt: creative.lastModifiedAt ? new Date(creative.lastModifiedAt).toISOString() : undefined,
    ...(includeContent ? { content: creative.content } : {}),
  };
}

function humanSchedule(schedule: { start?: number; end?: number } | undefined) {
  if (!schedule) return undefined;
  return {
    start: schedule.start ? new Date(schedule.start).toISOString() : undefined,
    end: schedule.end ? new Date(schedule.end).toISOString() : null,
  };
}

function countBy(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const value of values) out[value] = (out[value] ?? 0) + 1;
  return out;
}

export function startOfWindow(days: number): { year: number; month: number; day: number } {
  const date = new Date(Date.now() - days * 86_400_000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function isoDate(date: { year: number; month: number; day: number }): string {
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

export async function resolveNames(
  client: LinkedInClient,
  urns: string[],
): Promise<Record<string, string>> {
  const unique = [...new Set(urns.filter(Boolean))];
  const out: Record<string, string> = {};
  for (let i = 0; i < unique.length; i += 100) {
    const batch = unique.slice(i, i + 100);
    try {
      const page = await client.targetingEntities({ finder: "urns", urns: batch });
      for (const entity of page.elements ?? []) {
        const urn = typeof entity.urn === "string" ? entity.urn : undefined;
        const name = typeof entity.name === "string" ? entity.name : undefined;
        if (urn && name) out[urn] = name;
      }
    } catch {
    }
  }
  return out;
}

export { LINKEDIN_DIMENSION_CATALOG, LINKEDIN_METRIC_CATALOG, accountId, creativeUrn };

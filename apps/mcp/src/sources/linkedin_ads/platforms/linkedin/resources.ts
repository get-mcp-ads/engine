import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { LINKEDIN_DIMENSION_CATALOG, LINKEDIN_PIVOTS } from "./catalog/dimensions.js";
import { LINKEDIN_METRIC_CATALOG } from "./catalog/metrics.js";
import { READ_ENDPOINT_ALLOWLIST } from "./client.js";
import { LINKEDIN_DEFAULT_VERSION } from "../../config.js";

function json(uri: string, body: unknown) {
  return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(body, null, 2) }] };
}

export function registerLinkedInResources(server: McpServer): void {
  server.resource("linkedin-manifest", "linkedin://manifest", async () =>
    json("linkedin://manifest", {
      name: "LinkedIn Ads MCP",
      platform: "linkedin_ads",
      apiVersion: `LinkedIn Marketing API, LinkedIn-Version ${LINKEDIN_DEFAULT_VERSION}`,
      hierarchy: [
        "Ad account holds the currency and the billing.",
        "Campaign group holds a shared budget, a schedule and a bid strategy.",
        "Campaign holds the targeting, the objective and the bid.",
        "Creative is the ad itself, and carries its own review verdict.",
      ],
      resources: [
        "linkedin://manifest",
        "linkedin://metrics",
        "linkedin://pivots",
        "linkedin://reporting-rules",
        "linkedin://targeting",
        "linkedin://recipes",
        "linkedin://read-endpoints",
      ],
      safety: [
        "Reads never return an OAuth token.",
        "Write tools preview by default and need an explicit confirm.",
        "Campaign groups, campaigns and ads created through this gateway are always DRAFT in a selected authorized account. Activation (linkedin_update_entity ACTIVE) only on explicit request; a DRAFT ad is deleted with linkedin_delete_draft_ad.",
        "No tool returns submitted lead gen data.",
      ],
    }),
  );

  server.resource("linkedin-metrics", "linkedin://metrics", async () =>
    json("linkedin://metrics", {
      total: LINKEDIN_METRIC_CATALOG.length,
      fromApi: LINKEDIN_METRIC_CATALOG.filter((m) => m.type === "api").length,
      computedByGateway: LINKEDIN_METRIC_CATALOG.filter((m) => m.type === "calculated").length,
      fieldCeiling:
        "LinkedIn accepts at most 20 fields per report, and dateRange plus pivotValues take two of them. " +
        "A calculated metric costs its inputs, not one slot.",
      metrics: LINKEDIN_METRIC_CATALOG.map((metric) => ({
        key: metric.key,
        name: metric.name,
        description: metric.description,
        category: metric.category,
        format: metric.format,
        apiField: metric.apiField || null,
        source: metric.type === "calculated" ? "computed by the gateway" : "returned by LinkedIn",
        formula: metric.formula,
        unavailableWith: metric.incompatibleWith,
      })),
    }),
  );

  server.resource("linkedin-pivots", "linkedin://pivots", async () =>
    json("linkedin://pivots", {
      pivots: LINKEDIN_PIVOTS,
      finders: {
        analytics: "One pivot. Used by linkedin_get_insights.",
        statistics: "Up to three pivots at once. Used by linkedin_run_statistics_report.",
        attributedRevenueMetrics: "ACCOUNT, CAMPAIGN_GROUP or CAMPAIGN only. Used by linkedin_get_revenue_attribution.",
      },
      dimensions: LINKEDIN_DIMENSION_CATALOG.map((dimension) => ({
        key: dimension.key,
        name: dimension.name,
        description: dimension.description,
        category: dimension.category,
        apiField: dimension.apiField,
        requiredLevel: dimension.requiredLevel,
        incompatibleWith: dimension.incompatibleWith,
      })),
    }),
  );

  server.resource("linkedin-reporting-rules", "linkedin://reporting-rules", async () =>
    json("linkedin://reporting-rules", {
      scoping:
        "adAnalytics needs at least one entity facet: accounts, campaigns, campaignGroups or creatives. " +
        "Without one it returns an empty list rather than an error, which reads as zero spend.",
      pagination: "adAnalytics does not paginate. A report is capped at 15,000 rows.",
      retention: {
        performance: "10 years.",
        professionalDemographics: "2 years.",
        dailyGranularity:
          "Daily rows older than 6 months are rolled up. With timeGranularity ALL over such a range, LinkedIn rounds the boundaries to whole months.",
      },
      freshness: {
        performance: "Near real time.",
        demographics: "Can lag 12 to 24 hours.",
        videoWatchTime: "Can lag up to 48 hours.",
      },
      demographics: [
        "Top 100 values per creative per day.",
        "Values with fewer than 3 events are dropped.",
        "Approximate by design, so daily rows summed will not match the same range asked for once.",
        "Carousel metrics, conversion value and reach are not returned with a demographic pivot.",
      ],
      throttling:
        "45 million metric values per five minutes, counted as fields times rows. Asking for fewer fields is the fix, not retrying.",
      ratios:
        "LinkedIn returns raw terms only. CTR, CPC, CPM, CPL, CPA and the rest are computed by this gateway from the fields it requested, and are omitted rather than set to zero when the denominator is zero.",
      viral:
        "Viral impressions are not included in impressions. Adding the two double counts nothing, but reporting only impressions understates the reach a campaign paid for.",
    }),
  );

  server.resource("linkedin-targeting", "linkedin://targeting", async () =>
    json("linkedin://targeting", {
      shape:
        "Targeting is a boolean tree of facet URNs. This gateway takes it as JSON: " +
        '{ include: [ { locations: ["urn:li:geo:105015875"] }, { seniorities: ["urn:li:seniority:6"] } ], exclude: { industries: ["urn:li:industry:47"] } }. ' +
        "Groups in include are combined with AND, values inside a group with OR.",
      discovery: [
        "linkedin_get_targeting_facets lists the categories and which finder each supports.",
        "linkedin_get_targeting_entities turns a name into the URN a campaign stores.",
        "Locations and profile locations only answer through typeahead since the Bing geo migration.",
      ],
      limits: [
        "Most facets cap a campaign at 100 entities, employers and geos at 200.",
        "A campaign needs an audience of at least 300 members to run.",
        "Member group targeting is disabled in the EEA and Switzerland.",
      ],
      widening:
        "audienceExpansionEnabled and offsiteDeliveryEnabled both reach beyond the stated criteria. Reading the criteria alone overstates how tightly a campaign is targeted.",
      notice:
        "LinkedIn tools may not be used to discriminate based on personal characteristics such as gender, age, race or ethnicity.",
    }),
  );

  server.resource("linkedin-recipes", "linkedin://recipes", async () =>
    json("linkedin://recipes", {
      recipes: [
        {
          question: "Why is nothing serving on this account?",
          steps: [
            "linkedin_get_delivery_status with the account.",
            "Read blockedByReason: a parent hold makes everything under it moot.",
            "If the holds are creative level, linkedin_get_creative_review_status for the rejection reasons.",
          ],
        },
        {
          question: "What did we spend by campaign last month, with CPC and CPM?",
          steps: [
            "linkedin_get_insights with pivot CAMPAIGN, timeGranularity ALL and the default metrics.",
            "The ratios come back computed, with the raw terms alongside them.",
          ],
        },
        {
          question: "Which job titles and company sizes actually saw the ads?",
          steps: [
            "linkedin_get_demographics with breakdown MEMBER_JOB_TITLE, then MEMBER_COMPANY_SIZE.",
            "Read the caveats: this is a truncated, approximate top 100, not a census.",
          ],
        },
        {
          question: "How big is this audience, and what should we bid?",
          steps: [
            "linkedin_get_targeting_entities to turn names into URNs.",
            "linkedin_estimate_audience to check the 300 member floor.",
            "linkedin_get_bid_guidance with the campaign type, bid type and the daily budget you plan to run.",
            "linkedin_get_supply_forecast for impressions and reach over the window.",
          ],
        },
        {
          question: "Did LinkedIn influence pipeline, not just clicks?",
          steps: [
            "linkedin_get_revenue_attribution with pivot CAMPAIGN over 30 to 366 days.",
            "An empty answer means no CRM is connected, not that nothing converted.",
          ],
        },
      ],
    }),
  );

  server.resource("linkedin-read-endpoints", "linkedin://read-endpoints", async () =>
    json("linkedin://read-endpoints", {
      tool: "linkedin_get_read_endpoint",
      allowedRoots: READ_ENDPOINT_ALLOWLIST,
      note:
        "Anything outside this list is refused rather than attempted. Parameters are passed through as Rest.li, " +
        "so URNs have to be percent encoded while parentheses, colons and commas must not be.",
    }),
  );
}

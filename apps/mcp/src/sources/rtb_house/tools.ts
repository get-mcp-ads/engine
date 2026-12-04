import { RTB_METRICS, RTB_DIMENSIONS } from "./catalog";
export { RTB_METRICS, RTB_DIMENSIONS } from "./catalog";
import { z } from "zod";
import { RtbHouseClient } from "@get-mcp-ads/db/rtbhouse";
import type { ToolShape } from "../../registry";
import { applyRtbCalculations, CONVERSION_METRICS, planRtbMetrics } from "./report-metrics";

type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void };
export type RtbConfig = { accessToken: string };
const id = z.string().regex(/^[a-zA-Z0-9_]+$/).max(128);
const account = { advertiserId: id.describe("RTB House advertiser hash. Use list_accounts for the selected accounts.") };
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "Use a real date, YYYY-MM-DD.");
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });

function register(c: Collector, name: string, description: string, shape: ToolShape, handler: (args: Record<string, any>) => Promise<unknown>) {
  const schema = z.object(shape).strict();
  c.tool(name, description, shape, async args => handler(schema.parse(args)));
}

export function registerRtbReads(c: Collector, config: RtbConfig) {
  const api = new RtbHouseClient(config.accessToken);
  register(c, "rtb_house_get_advertiser", "Read RTB House advertiser details, status, currency, available attribution conventions and permissions.", account,
    async a => ok(await api.advertiser(a.advertiserId)));
  register(c, "rtb_house_get_campaigns", "Read RTB House campaigns, including paused campaigns and isEditable. Campaign hashes are subcampaigns in statistics.", account,
    async a => ok(await api.campaigns(a.advertiserId)));
  register(c, "rtb_house_get_insights", "Read RTB House daily or grouped performance. Conversion metrics require an explicit countConvention. Returns available metrics, labelled ratio calculations, unavailableMetrics and partial coverage, with attribution, currency and UTC offset. Never sum ratios or reach across rows. RTB House validates dimension combinations.", {
    ...account, dayFrom: date.describe("First report date, inclusive, YYYY-MM-DD."), dayTo: date.describe("Last report date, inclusive, YYYY-MM-DD; at most 366 days after the start including both endpoints."),
    groupBy: z.array(z.enum(RTB_DIMENSIONS)).min(1).max(4).default(["day"]).describe("Native dimensions to group by; RTB House validates compatible combinations."),
    metrics: z.array(z.enum(RTB_METRICS)).min(1).max(RTB_METRICS.length).default(["campaignCost", "impsCount", "clicksCount"]).describe("Requested metrics. Unavailable advertiser metrics are reported explicitly. eCPC, eCPM and eCPA may be calculated from available native measurements, with formulas included."),
    countConvention: z.enum(["ATTRIBUTED", "POST_VIEW", "ALL_POST_CLICK", "ALL_CONVERSIONS"]).optional().describe("Explicit attribution convention, required when requesting conversion metrics."),
    utcOffsetHours: z.number().int().min(-12).max(14).default(0).describe("Fixed UTC offset for the whole report, not a timezone with daylight saving. Non-zero offsets restrict available dimensions."),
    campaignIds: z.array(id).min(1).max(50).optional().describe("Campaign hashes to filter, sent as subcampaigns."),
    limit: z.number().int().min(1).max(5000).default(1000).describe("Maximum rows returned to the assistant; truncation is reported explicitly."),
  }, async a => {
    const days = (Date.parse(a.dayTo) - Date.parse(a.dayFrom)) / 86_400_000;
    if (days < 0 || days >= 366) throw new Error("Choose an ordered date range of at most 366 days.");
    if (a.metrics.some((m: string) => CONVERSION_METRICS.has(m)) && !a.countConvention) throw new Error("Choose countConvention explicitly for conversion metrics.");
    const advertiser = await api.advertiser(a.advertiserId);
    const plan = planRtbMetrics(a.metrics, advertiser);
    const countConvention = plan.native.some(metric => CONVERSION_METRICS.has(metric)) ? a.countConvention : undefined;
    const nativeRows = plan.native.length ? await api.request<Record<string, unknown>[]>(`/advertisers/${a.advertiserId}/rtb-stats`, {
      dayFrom: a.dayFrom, dayTo: a.dayTo, groupBy: a.groupBy.join("-"), metrics: plan.native.join("-"),
      countConvention, utcOffsetHours: a.utcOffsetHours === 0 ? undefined : String(a.utcOffsetHours), subcampaigns: a.campaignIds?.join("-"),
    }) : [];
    const rows = applyRtbCalculations(nativeRows, a.metrics, plan);
    return ok({ advertiserId: a.advertiserId, currency: advertiser.currency, dayFrom: a.dayFrom, dayTo: a.dayTo,
      countConvention: countConvention ?? null, requestedCountConvention: a.countConvention ?? null,
      utcOffsetHours: a.utcOffsetHours, groupBy: a.groupBy, metrics: a.metrics,
      queriedMetrics: plan.native, calculatedMetrics: plan.calculations, unavailableMetrics: plan.unavailable,
      partial: plan.unavailable.length > 0,
      warnings: plan.unavailable.length ? [`RTB House does not enable these metrics for this advertiser: ${plan.unavailable.join(", ")}. They are omitted, not zero.`] : [],
      campaignIds: a.campaignIds ?? null, rows: rows.slice(0, a.limit), totalRows: rows.length, truncated: rows.length > a.limit });
  });
  register(c, "rtb_house_get_creatives", "Read RTB House creative names, statuses and preview links, including inactive creatives by default.", {
    ...account, activeOnly: z.boolean().default(false).describe("True returns only active creatives; false also includes inactive creatives."), campaignIds: z.array(id).min(1).max(50).optional(),
  }, async a => ok(await api.request(`/advertisers/${a.advertiserId}/rtb-creatives`, {
    activeOnly: String(a.activeOnly), subcampaigns: a.campaignIds?.join("-"),
  })));
  register(c, "rtb_house_get_offers", "Read product offers from an RTB House advertiser feed. A result reaching the limit may be incomplete.", {
    ...account, name: z.string().max(200).optional(), limit: z.number().int().min(1).max(1000).default(100),
  }, async a => {
    const rows = await api.request<unknown[]>(`/advertisers/${a.advertiserId}/offers`, { name: a.name, limit: String(a.limit) });
    return ok({ rows, possiblyTruncated: rows.length >= a.limit });
  });
}

export function registerRtbWrites(c: Collector, config: RtbConfig) {
  const api = new RtbHouseClient(config.accessToken);
  for (const target of ["campaign", "advertiser"] as const) {
    const name = `rtb_house_update_${target}_status`;
    register(c, name, target === "campaign"
      ? "Pause or activate one RTB House campaign. Checks advertiser membership and isEditable. Preview first, then confirm:true with expectedStatus from that preview. Activation may spend money."
      : "Pause or activate the ENTIRE RTB House advertiser. This controls delivery across its campaigns. Preview first, then confirm:true with expectedStatus. Activation may resume spending across active campaigns.", {
      ...account, ...(target === "campaign" ? { campaignId: id.describe("Campaign hash belonging to the selected advertiser.") } : {}), status: z.enum(["ACTIVE", "PAUSED"]).describe("Requested delivery status. ACTIVE may resume spending."),
      expectedStatus: z.enum(["ACTIVE", "PAUSED", "NEW", "READY"]).optional().describe("Required to apply: current status observed in the preview. Refuses if it has changed."),
      confirm: z.boolean().default(false).describe("False previews the change. True applies the explicitly approved change."),
    }, async a => {
      const advertiser = await api.advertiser(a.advertiserId);
      const entity = target === "campaign" ? (await api.campaigns(a.advertiserId)).find(row => row.hash === a.campaignId) : advertiser;
      if (!entity) throw new Error("The campaign does not belong to this advertiser or is not accessible.");
      const editable = target !== "campaign" || ("isEditable" in entity && entity.isEditable === true);
      const change = { advertiserId: a.advertiserId, advertiserName: advertiser.name, entityId: entity.hash, entityName: entity.name,
        currentStatus: entity.status, newStatus: a.status, scope: target === "advertiser" ? "All campaigns of this advertiser" : "One campaign",
        advertiserStatus: advertiser.status, editable, activationMaySpend: a.status === "ACTIVE" };
      if (!a.confirm) return ok({ applied: false, action: name, change,
        message: "Preview only. To apply the approved change, repeat with confirm:true and expectedStatus matching currentStatus. RTB House enforces the token's write permissions." });
      if (!editable) throw new Error("RTB House marks this campaign as not editable.");
      if (!a.expectedStatus || a.expectedStatus !== entity.status) throw new Error("The expected status is missing or stale. Preview again before confirming.");
      if (entity.status === a.status) return ok({ applied: false, unchanged: true, action: name, change });
      const path = `/advertisers/${a.advertiserId}` + (target === "campaign" ? `/campaigns/${a.campaignId}` : "") + "/status";
      await api.request(path, {}, "PUT", { isActive: a.status === "ACTIVE" });
      try {
        const observed = target === "campaign" ? (await api.campaigns(a.advertiserId)).find(row => row.hash === a.campaignId) : await api.advertiser(a.advertiserId);
        return ok({ applied: true, action: name, change, observedStatus: observed?.status, verified: observed?.status === a.status });
      } catch {
        return ok({ applied: true, action: name, change, verified: false, message: "RTB House acknowledged the change; read the status before any retry." });
      }
    });
  }
}

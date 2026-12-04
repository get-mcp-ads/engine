import { z } from "zod";
import { auditSnapshot } from "@get-mcp-ads/db/audit";
import type { CollectedTool } from "./registry";

export function mutationPreviewArgs(tool: Pick<CollectedTool, "shape">, args: Record<string, unknown>) {
  return { ...args, confirm: false, ...("validateOnly" in tool.shape ? { validateOnly: false } : {}) };
}

type Entity = {
  kind: "campaign" | "group" | "ad" | "budget" | "advertiser";
  id: string;
};
export function mutationEntity(args: Record<string, unknown>): Entity | null {
  for (const [kind, keys] of [
    ["ad", ["adId", "ad_id"]],
    [
      "group",
      [
        "adSetId",
        "adsetId",
        "adgroupId",
        "adGroupId",
        "ad_group_id",
        "adgroup_id",
        "line_item_id",
        "adSquadId",
        "assetGroupId",
        "campaignGroupId",
      ],
    ],
    ["budget", ["budgetId", "budget_id"]],
    ["campaign", ["campaignId", "campaign_id", "campaignHash"]],
    ["advertiser", ["advertiserHash"]],
  ] as const) {
    for (const key of keys)
      if (typeof args[key] === "string") return { kind, id: String(args[key]) };
  }
  return null;
}
const readers: Record<string, Partial<Record<Entity["kind"], string[]>>> = {
  openai_ads: {campaign:["openai_ads_get_campaign"],group:["openai_ads_get_ad_group"],ad:["openai_ads_get_ad"]},
  meta_ads: {
    campaign: ["meta_get_campaigns"],
    group: ["meta_get_adsets"],
    ad: ["meta_get_ads"],
  },
  google_ads: {
    campaign: ["google_ads_get_campaigns"],
    group: ["google_ads_get_adgroups"],
    budget: ["google_ads_get_budgets"],
  },
  tiktok_ads: {
    campaign: ["tiktok_get_campaigns"],
    group: ["tiktok_get_adgroups"],
    ad: ["tiktok_get_ads"],
  },
  apple_ads: {
    campaign: ["apple_ads_get_campaign"],
    group: ["apple_ads_get_adgroups"],
  },
  amazon_ads: {
    campaign: [
      "amazon_ads_get_campaigns",
      "amazon_ads_get_sb_campaigns",
      "amazon_ads_get_sd_campaigns",
    ],
    group: [
      "amazon_ads_get_ad_groups",
      "amazon_ads_get_sb_ad_groups",
      "amazon_ads_get_sd_ad_groups",
    ],
  },
  x_ads: { campaign: ["x_ads_get_campaign"], group: ["x_ads_get_line_item"] },
  reddit_ads: {
    campaign: ["reddit_get_campaign"],
    group: ["reddit_get_ad_group"],
    ad: ["reddit_get_ad"],
  },
  bing_ads: {
    campaign: ["bing_get_campaigns"],
    group: ["bing_get_ad_groups"],
    ad: ["bing_get_ads"],
  },
  linkedin_ads: {
    campaign: ["linkedin_get_campaigns"],
    group: ["linkedin_get_campaign_groups"],
  },
  snapchat_ads: {
    campaign: ["snapchat_get_campaigns"],
    ad: ["snapchat_get_ads"],
  },
  rtb_house: {
    campaign: ["rtb_house_get_campaigns"],
    advertiser: ["rtb_house_get_advertiser"],
  },
};
export function auditResult(result: unknown): unknown {
  const value = result as {
    structuredContent?: unknown;
    content?: { type: string; text?: string }[];
  };
  if (value?.structuredContent) return value.structuredContent;
  try {
    return JSON.parse(
      value.content
        ?.filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n") ?? "null",
    );
  } catch {
    return { availability: "unstructured_response" };
  }
}
function findEntity(value: unknown, entity: Entity, depth = 0): unknown {
  if (!value || typeof value !== "object" || depth > 10) return null;
  if (Array.isArray(value)) {
    for (const row of value) {
      const match = findEntity(row, entity, depth + 1);
      if (match) return match;
    }
    return null;
  }
  const row = value as Record<string, unknown>;
  const keys =
    entity.kind === "campaign"
      ? ["id", "campaign_id", "campaignId", "hash"]
      : entity.kind === "group"
        ? ["id", "adset_id", "adgroup_id", "adGroupId", "ad_group_id"]
        : entity.kind === "ad"
          ? ["id", "ad_id", "adId"]
          : entity.kind === "budget"
            ? ["id", "budget_id", "budgetId"]
            : ["id", "hash"];
  if (keys.some((key) => String(row[key] ?? "") === entity.id))
    return auditSnapshot(row);
  for (const nested of Object.values(row)) {
    const match = findEntity(nested, entity, depth + 1);
    if (match) return match;
  }
  return null;
}
export async function readMutationState(
  platform: string,
  args: Record<string, unknown>,
  tools: CollectedTool[],
): Promise<unknown> {
  const entity = mutationEntity(args);
  if (!entity)
    return {
      availability: "no_single_entity",
      reason:
        "Creation or batch operation; see the provider result and requested changes.",
    };
  for (const name of readers[platform]?.[entity.kind] ?? []) {
    const tool = tools.find((t) => t.name === name);
    if (!tool) continue;
    const values: Record<string,unknown> = { ...args, limit: 100, maxResults: 100, offset: 0 };
    if(platform === "openai_ads") values[entity.kind === "campaign" ? "campaignId" : entity.kind === "group" ? "adGroupId" : "adId"] = entity.id;
    if (platform === "meta_ads") {
      delete (values as Record<string, unknown>).campaignId;
      delete (values as Record<string, unknown>).adSetId;
      delete (values as Record<string, unknown>).adsetId;
    }
    const input = z.object(tool.shape).safeParse(values);
    if (!input.success) continue;
    try {
      const result = (await tool.handler(input.data)) as { isError?: boolean };
      if (result.isError) continue;
      const match = findEntity(auditResult(result), entity);
      if (match) return { availability: "captured", entity: match };
    } catch {
    }
  }
  return {
    availability: "unavailable",
    entity_id: entity.id,
    reason:
      "The provider did not return this entity in the bounded audit read.",
  };
}

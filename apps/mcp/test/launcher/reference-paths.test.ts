import { describe, expect, it } from "vitest";
import { resolveArguments } from "../../src/launcher/policy";

const plan = (path: string) => {
  const target = {
    id: "ms", platform: "bing_ads", accountId: "180000001", currency: "EUR", formats: ["text"], initialDeliveryState: "PAUSED",
    steps: [
      { id: "campaign", tool: "bing_create_campaign", label: "c", phase: "build", arguments: { data: { Name: "C" } } },
      { id: "adgroup", tool: "bing_create_ad_group", label: "g", phase: "build", arguments: { data: { Name: "G" }, campaignId: { $ref: `campaign#${path}`, sample: "571882593" }, campaignType: "Search" } },
    ],
  };
  return { target, plan: { targets: [target], assets: [] } };
};

describe("launcher references against what a step returns", () => {
  it("refuses at preparation a path that wraps a top-level Microsoft reply in /result, and names the right one", () => {
    const { target, plan: p } = plan("/result/CampaignIds/0");
    expect(() => resolveArguments(target.steps[1] as any, target as any, p as any)).toThrow("use campaign#/CampaignIds/0");
  });
  it("keeps the right path, and resolves it once the step ran", () => {
    const { target, plan: p } = plan("/CampaignIds/0");
    expect(resolveArguments(target.steps[1] as any, target as any, p as any).campaignId).toBe("571882593");
    expect(resolveArguments(target.steps[1] as any, target as any, p as any, { campaign: { CampaignIds: ["571983798"], PartialErrors: [] } }).campaignId).toBe("571983798");
  });
});

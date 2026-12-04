import { describe, expect, it } from "vitest";
import { PLANS, PLAN_ORDER, effectiveLimits, planAllows, planCallLimit } from "@get-mcp-ads/db/plans";
import { ALWAYS } from "../src/gateway";
import { DATA_TOOLS, LAUNCHER_ACCESS_TOOLS, featureFor, toolAllowed } from "../src/tool-access";

describe("self-hosted access", () => {
  it("opens every announced tool on every plan", () => {
    for (const plan of ["free", "starter", "pro", "team", "enterprise"] as const) {
      for (const tool of ALWAYS) expect(toolAllowed(tool.name, plan), `${tool.name} ${plan}`).toBe(true);
    }
  });

  it("gives every plan every capability, without call, seat or account limits", () => {
    for (const id of PLAN_ORDER) {
      for (const feature of ["creatives", "memory", "clientMemory"] as const) expect(planAllows(id, feature)).toBe(true);
      expect(PLANS[id].writes).toBe(true);
      expect(planCallLimit(id)).toBeNull();
      expect(effectiveLimits(id, { accounts: 3, seats: 3 })).toMatchObject({ seats: null, adAccounts: null, activeAlerts: null, maxAccounts: null });
    }
  });

  it("still classifies capabilities for the catalogue", () => {
    expect(featureFor("get_creative_gallery")).toBe("creatives");
    expect(featureFor("detect_brand_terms")).toBeNull();
    expect(featureFor("list_accounts")).toBeNull();
    for (const name of DATA_TOOLS) expect(toolAllowed(name, "free")).toBe(true);
    for (const name of LAUNCHER_ACCESS_TOOLS) expect(toolAllowed(name, "free")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { ALERT_TOOLS } from "../src/alert-tools";
import { gatewayCatalogue, listTools, routedName } from "../src/gateway";
import { toolTitle } from "../src/tool-titles";

describe("tool titles", () => {
  it("gives every tool a title and a read or write hint", async () => {
    const listed = await listTools(null, { orgId: "o", plan: "enterprise" } as never);
    for (const tool of [...gatewayCatalogue(), ...listed] as { name: string; title?: string; annotations: Record<string, unknown> }[]) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.annotations.title, tool.name).toBe(tool.title);
      expect(typeof tool.annotations.readOnlyHint, tool.name).toBe("boolean");
      expect(tool.name.length, tool.name).toBeLessThanOrEqual(64);
    }
    expect(ALERT_TOOLS.length).toBeGreaterThan(0);
  });

  it("names the source and keeps a declared title", () => {
    expect(toolTitle("tiktok_update_campaign_budget")).toBe("TikTok: Update campaign budget");
    expect(toolTitle("google_ads_get_search_terms")).toBe("Google Ads: Get search terms");
    expect(toolTitle("meta_update_adset_status")).toBe("Meta: Update ad set status");
    expect(toolTitle("ga4_run_report")).toBe("Google Analytics: Run report");
    expect(toolTitle("list_accounts")).toBe("List accounts");
    const cockpit = gatewayCatalogue().find((t) => t.name === "open_ads_cockpit");
    expect(cockpit?.title).toBe("Ads cockpit");
  });
});

describe("read and write routers", () => {
  it("lists run_tool as read-only and run_write_tool as destructive", () => {
    const catalogue = gatewayCatalogue();
    const read = catalogue.find((t) => t.name === "run_tool")!;
    const write = catalogue.find((t) => t.name === "run_write_tool")!;
    expect(read.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(write.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it("runs reads through run_tool", () => {
    expect(routedName("run_tool", { name: "meta_get_insights" })).toEqual({ name: "run_tool" });
  });

  it("runs changes through run_write_tool, which then continues as run_tool", () => {
    expect(routedName("run_write_tool", { name: "meta_update_campaign_status" })).toEqual({ name: "run_tool" });
  });

  it("refuses a change sent to run_tool without naming run_tool, so Apps retry instead of reporting a stale list", () => {
    const routed = routedName("run_tool", { name: "meta_update_campaign_status" });
    expect("refusal" in routed).toBe(true);
    const text = "refusal" in routed ? routed.refusal.content.map((c) => c.text).join(" ") : "";
    expect(text).toContain("run_write_tool");
    expect(text).toContain("WRITE_ROUTER_REQUIRED");
    expect(/run_tool/.test(text)).toBe(false);
  });

  it("refuses a read sent to run_write_tool, and routing a router", () => {
    const read = routedName("run_write_tool", { name: "meta_get_insights" });
    expect("refusal" in read && read.refusal.content[1].text).toContain("READ_ROUTER_REQUIRED");
    expect("refusal" in routedName("run_tool", { name: "run_write_tool" })).toBe(true);
  });

  it("leaves other tools and unknown names to the usual checks", () => {
    expect(routedName("list_accounts", {})).toEqual({ name: "list_accounts" });
    expect(routedName("run_tool", { name: "no_such_tool" })).toEqual({ name: "run_tool" });
  });
});

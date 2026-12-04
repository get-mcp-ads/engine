import { describe, expect, it } from "vitest";
import { callTool, preflight } from "../src/gateway";
import type { BoundAccount } from "../src/types";

const free: BoundAccount = {
  orgId: "00000000-0000-4000-8000-000000000001",
  orgName: "Test",
  plan: "free",
  orgCreatedAt: new Date().toISOString(),
  tokenId: "t",
  clientName: "test",
};

type Refused = { isError?: boolean; content: { type: string; text: string }[] };

function machineBlock(result: Refused) {
  expect(result.isError).toBe(true);
  expect(result.content.length).toBeGreaterThanOrEqual(2);
  const parsed = JSON.parse(result.content[1].text) as { error: Record<string, unknown> };
  return parsed.error;
}

describe("coded refusals", () => {
  it("UNKNOWN_TOOL says to call search_tools", () => {
    const r = preflight("nonexistent_tool", free) as Refused;
    const e = machineBlock(r);
    expect(e.code).toBe("UNKNOWN_TOOL");
    expect(e.recoverable).toBe(false);
    expect(String(e.next_action)).toContain("search_tools");
  });

  it("never refuses a write for the plan on a self-hosted instance", () => {
    expect(preflight("meta_update_campaign_status", free)).toBeNull();
  });

  it("DATABASE_UNAVAILABLE is recoverable and reassures about the accounts", async () => {
    const r = (await callTool("list_accounts", {}, free, null, {} as never)) as Refused;
    const e = machineBlock(r);
    expect(e.code).toBe("DATABASE_UNAVAILABLE");
    expect(e.recoverable).toBe(true);
    expect(r.content[0].text).toContain("Nothing was changed");
  });

  it("UNKNOWN_SKILL points to search_skills", async () => {
    const r = (await callTool("get_skill", { slug: "nope" }, free, null, {} as never)) as Refused;
    const e = machineBlock(r);
    expect(e.code).toBe("UNKNOWN_SKILL");
    expect(String(e.next_action)).toContain("search_skills");
  });
});

describe("unknown tool names", () => {
  it("name the closest catalogue tools", async () => {
    const { closestToolNames } = await import("../src/gateway");
    expect(closestToolNames("delete_alert")).toContain("manage_alert");
    expect(closestToolNames("create_alert")).toContain("prepare_alert");
    expect(closestToolNames("zzz")).toEqual([]);
  });
});

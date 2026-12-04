import { afterEach, expect, it, vi } from "vitest";
const rows = vi.hoisted(() => ({ value: [] as Record<string, unknown>[] }));
vi.mock("@/lib/auth", () => ({ currentUser: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: () => ({ select: () => ({ from: () => ({ where: async () => rows.value }) }) }) }));
import { listConnections } from "@/lib/workspace";
afterEach(() => { rows.value = []; vi.unstubAllEnvs(); });
it("shows a newly connected Reddit account before MCP selection, including after deselection", async () => {
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "true");
  for (const mcpEnabled of [undefined, false]) {
    rows.value = [{ platform: "reddit_ads", status: "active", accountIds: [], metadata: { mcpEnabled, available: [{ id: "a2_own", label: "Owned account" }] } }];
    expect(await listConnections("customer")).toEqual([expect.objectContaining({ platform: "reddit_ads", status: "active", accountIds: [], available: [{ id: "a2_own", label: "Owned account" }] })]);
  }
});
it("hides a disabled Reddit deployment and unselected Microsoft private preview", async () => {
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "false");
  rows.value = [
    { platform: "reddit_ads", status: "active", metadata: { mcpEnabled: true } },
    { platform: "bing_ads", status: "active", metadata: { privatePreview: true, mcpEnabled: false } },
  ];
  expect(await listConnections("customer")).toEqual([]);
});

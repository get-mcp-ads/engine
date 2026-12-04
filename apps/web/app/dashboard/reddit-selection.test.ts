import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@get-mcp-ads/db/audit", () => ({recordAudit:vi.fn(async()=>"audit-id")}));
const mocks = vi.hoisted(() => ({
  workspace: vi.fn(), verify: vi.fn(), connections: vi.fn(), execute: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: { protect: vi.fn() } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/connections", () => ({ disconnectPlatform: vi.fn() }));
vi.mock("@/lib/reddit/connection", () => ({ verifyAllRedditConnections: mocks.verify }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: mocks.execute }));
vi.mock("@/lib/db", () => ({ db: () => ({ execute: mocks.execute }) }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace, listConnections: mocks.connections }));
import { saveSelection } from "./actions";
const current = { platform: "reddit_ads", status: "active", accountIds: [], available: [{id:"a2_owned"},{id:"999"}] };
const form = (account = "a2_owned") => { const data = new FormData(); data.set("platform", "reddit_ads"); data.set("account", account); return data; };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "a".repeat(64));
  vi.stubEnv("ADS_REDDIT_ALLOWED_ORG_IDS", "allowed");
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "true");
  mocks.workspace.mockResolvedValue({ orgId: "allowed", role: "owner", plan: "enterprise" });
  mocks.verify.mockResolvedValue([{ id: "a2_owned" }]);
  mocks.connections.mockResolvedValue([current]);
});
afterEach(() => vi.unstubAllEnvs());
describe("private Reddit MCP account selection", () => {
  it("rejects a provider-visible account outside the verified Reddit list before DB writes", async () => {
    expect(await saveSelection(null, form("999"))).toMatchObject({ ok: false, error: expect.stringContaining("verified Reddit") });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("keeps the workspace role guard ahead of provider access", async () => {
    mocks.workspace.mockResolvedValue({ orgId: "allowed", role: "member", plan: "enterprise" });
    expect(await saveSelection(null, form())).toMatchObject({ ok: false });
    expect(mocks.verify).not.toHaveBeenCalled(); expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("saves only the verified selection", async () => {
    expect(await saveSelection(null, form())).toEqual({ ok: true });
    expect(mocks.execute).toHaveBeenCalledOnce();
  });
});

it("blocks external selection before provider access while Reddit is closed", async () => {
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "false");
  expect(await saveSelection(null, form())).toMatchObject({ ok: false, error: expect.stringContaining("not available") });
  expect(mocks.verify).not.toHaveBeenCalled(); expect(mocks.execute).not.toHaveBeenCalled();
});

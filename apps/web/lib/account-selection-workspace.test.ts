import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ sql: vi.fn(), execute: vi.fn(), connections: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@get-mcp-ads/db/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: mocks.sql }));
vi.mock("@/lib/db", () => ({ db: () => ({ execute: mocks.execute }) }));
vi.mock("@/lib/workspace", () => ({ listConnections: mocks.connections }));
import { applySelection, organisationSelection } from "./account-selection";

const ORG = "00000000-0000-4000-8000-0000000000aa";
const HERE = "11111111-1111-4111-8111-111111111111";
const owner = { orgId: ORG, userId: "owner-1", workspaceId: HERE, role: "owner", plan: "enterprise" } as never;
const member = { orgId: ORG, userId: "user-1", workspaceId: HERE, role: "member", plan: "enterprise" } as never;
const placed = [
  { account_id: "a1", workspace_id: ORG },
  { account_id: "a2", workspace_id: HERE },
  { account_id: "a4", workspace_id: ORG },
  { account_id: "a4", workspace_id: HERE },
];
const rows = [
  { created_by: "owner-1", account_ids: ["a1", "a2", "a4"], available: [{ id: "a1" }, { id: "a2" }, { id: "a3" }, { id: "a4" }] },
  { created_by: "user-1", account_ids: [], available: [{ id: "m1" }] },
];
let ticked = ["a1", "a2", "a4"];

beforeEach(() => {
  vi.resetAllMocks();
  ticked = ["a1", "a2", "a4"];
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray) => {
    const text = strings.join("?");
    if (text.includes("FROM ad_connections")) return rows;
    if (text.includes("SELECT workspace_id::text AS workspace_id,account_id FROM workspace_accounts")) return placed;
    if (text.includes("SELECT account_id FROM workspace_accounts")) return placed.filter((p) => p.workspace_id === HERE);
    if (text.includes("FROM workspaces")) return [{ id: HERE, is_default: false }];
    return [];
  });
  mocks.execute.mockImplementation(async (statement: { queryChunks: unknown[] }) => {
    const json = statement.queryChunks.find((c) => typeof c === "string" && c.startsWith("["));
    if (json) ticked = JSON.parse(String(json));
    return [];
  });
  mocks.connections.mockImplementation(async () => [{ platform: "meta_ads", status: "active", accountIds: ticked, available: ["a1", "a2", "a3", "a4", "m1"].map((id) => ({ id })) }]);
});

const statements = (needle: string) => mocks.sql.mock.calls.filter(([strings]) => (strings as TemplateStringsArray).join("?").includes(needle));
const dashboard = { confirmed: false, channel: "dashboard" as const, perWorkspace: true };

it("computes the organisation's set from one workspace's choice", () => {
  expect(organisationSelection(["a1", "a2", "a4"], placed, HERE, ["a1"]).sort()).toEqual(["a1", "a4"]);
  expect(organisationSelection(["a1", "a2", "a4"], placed, HERE, []).sort()).toEqual(["a1", "a4"]);
  expect(organisationSelection(["a1", "a2", "a4"], placed, ORG, []).sort()).toEqual(["a2", "a4"]);
  expect(organisationSelection(["a1"], [{ account_id: "a1", workspace_id: ORG }], HERE, ["a3"]).sort()).toEqual(["a1", "a3"]);
});

it("ticks here an account another workspace already reaches, without taking it from there", async () => {
  await expect(applySelection(owner, "meta_ads", ["a1", "a2", "a4"], dashboard)).resolves.toEqual({ ok: true });
  expect([...ticked].sort()).toEqual(["a1", "a2", "a4"]);
  const insert = statements("INSERT INTO workspace_accounts")[0];
  expect(insert[2]).toBe(HERE);
  expect([...(insert[4] as string[])].sort()).toEqual(["a1", "a2", "a4"]);
  expect(statements("DELETE FROM workspace_accounts").some(([, , w]) => w === ORG)).toBe(false);
});

it("unticking here keeps accounts other workspaces reach and drops one held only here", async () => {
  await expect(applySelection(owner, "meta_ads", [], dashboard)).resolves.toEqual({ ok: true });
  expect([...ticked].sort()).toEqual(["a1", "a4"]);
  const removal = statements("DELETE FROM workspace_accounts")[0];
  expect(removal[2]).toBe(HERE);
  expect(removal[4]).toEqual([]);
});

it("files a brand-new account in this workspace only", async () => {
  await expect(applySelection(owner, "meta_ads", ["a2", "a3", "a4"], dashboard)).resolves.toEqual({ ok: true });
  expect([...ticked].sort()).toEqual(["a1", "a2", "a3", "a4"]);
  const fromDefault = statements("DELETE FROM workspace_accounts").find(([, , w]) => w === ORG);
  expect(fromDefault?.[4]).toEqual(["a3"]);
});

it("lets a member add an account reached elsewhere only from a login they connected", async () => {
  await expect(applySelection(member, "meta_ads", ["a2", "m1"], dashboard)).resolves.toEqual({ ok: true });
  await expect(applySelection(member, "meta_ads", ["a1"], dashboard)).rejects.toThrow("login you connected");
});

it("refuses a save for a workspace the member cannot open", async () => {
  await expect(applySelection(member, "meta_ads", ["m1"], { ...dashboard, workspaceId: ORG })).rejects.toThrow("only for a workspace you can open");
});

it("keeps the organisation-wide contract for the plugin", async () => {
  await expect(applySelection(owner, "meta_ads", ["a1"], { confirmed: false, channel: "plugin", perWorkspace: true })).resolves.toEqual({ ok: true });
  expect(ticked).toEqual(["a1"]);
  expect(statements("INSERT INTO workspace_accounts")).toHaveLength(0);
});

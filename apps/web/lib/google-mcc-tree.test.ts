import { afterEach, describe, expect, it, vi } from "vitest";
import { listAvailableAccounts, type AvailableAccount } from "./platform-accounts";

const AGENCY = "1000000001", RETAIL = "2000000001", TRAVEL = "2000000002", OUTLET = "3000000001";
const R1 = "4000000001", R2 = "4000000002", T1 = "4000000003", O1 = "4000000004", DIRECT_CHILD = "4000000005", LOOSE = "5000000001";

const row = (id: string, level: number, manager = false) => ({ customerClient: {
  id, level: String(level), manager, status: "ENABLED", descriptiveName: `Name ${id}`, currencyCode: "EUR",
} });

const FROM_AGENCY = [row(AGENCY, 0, true), row(RETAIL, 1, true), row(TRAVEL, 1, true), row(DIRECT_CHILD, 1),
  row(R1, 2), row(R2, 2), row(OUTLET, 2, true), row(T1, 2), row(O1, 3)];
const CHILDREN: Record<string, ReturnType<typeof row>[]> = {
  [RETAIL]: [row(R1, 1), row(R2, 1), row(OUTLET, 1, true)],
  [TRAVEL]: [row(T1, 1)],
  [OUTLET]: [row(O1, 1)],
};

type Call = { customer: string; query: string; login: string | null };

function google(roots: string[], options: { failing?: Set<string>; extra?: Record<string, ReturnType<typeof row>[]> } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("customers:listAccessibleCustomers")) return Response.json({ resourceNames: roots.map((id) => `customers/${id}`) });
    const customer = url.match(/customers\/(\d+)\/googleAds:search/)?.[1] ?? "";
    const headers = new Headers(init?.headers);
    const query = String(JSON.parse(String(init?.body)).query);
    calls.push({ customer, query, login: headers.get("login-customer-id") });
    if (options.failing?.has(customer)) return Response.json({ error: "PERMISSION_DENIED" }, { status: 403 });
    if (query.includes("WHERE customer_client.level = 1")) return Response.json({ results: CHILDREN[customer] ?? [] });
    if (customer === AGENCY) return Response.json({ results: FROM_AGENCY });
    if (options.extra?.[customer]) return Response.json({ results: options.extra[customer] });
    return Response.json({ results: [row(customer, 0)] });
  }));
  return calls;
}

const byId = (accounts: AvailableAccount[]) => new Map(accounts.map((a) => [a.id, a]));

afterEach(() => vi.unstubAllGlobals());

describe("Google Ads MCC of MCCs", () => {
  it("gives every account its true manager, at any depth, and keeps the agency as the access route", async () => {
    const calls = google([AGENCY, LOOSE]);
    const accounts = await listAvailableAccounts("google_ads", "access", "developer");
    const found = byId(accounts);

    expect(found.get(AGENCY)).toMatchObject({ manager: true, directAccess: true });
    expect(found.get(AGENCY)?.parentId).toBeUndefined();
    expect(found.get(LOOSE)).toMatchObject({ directAccess: true });
    expect(found.get(LOOSE)?.parentId).toBeUndefined();

    const tree: Record<string, string> = { [RETAIL]: AGENCY, [TRAVEL]: AGENCY, [DIRECT_CHILD]: AGENCY, [R1]: RETAIL, [R2]: RETAIL, [OUTLET]: RETAIL, [T1]: TRAVEL, [O1]: OUTLET };
    for (const [id, parent] of Object.entries(tree)) {
      expect(found.get(id), id).toMatchObject({ parentId: parent, loginCustomerId: AGENCY });
    }
    expect(found.get(O1)?.level).toBe(3);
    expect(found.get(R1)?.level).toBe(2);

    for (const call of calls.filter((c) => !c.query.includes("level = 1"))) expect(call.login, call.customer).toBeNull();
    const resolved = calls.filter((c) => c.query.includes("level = 1"));
    expect(resolved.map((c) => c.customer).sort()).toEqual([OUTLET, RETAIL, TRAVEL].sort());
    for (const call of resolved) expect(call.login).toBe(AGENCY);
  });

  it("records the access route the Worker reads (credentials.ts managerFor, apps/mcp/test/account-tree.test.ts)", async () => {
    google([AGENCY, LOOSE]);
    const found = byId(await listAvailableAccounts("google_ads", "access", "developer"));
    for (const id of [R1, R2, T1, O1, DIRECT_CHILD, RETAIL, OUTLET]) expect(found.get(id)?.loginCustomerId, id).toBe(AGENCY);
    for (const id of [AGENCY, LOOSE]) expect(found.get(id)?.loginCustomerId, id).toBeUndefined();
  });

  it("leaves a sub-manager's accounts under their access route when that sub-manager cannot be read", async () => {
    google([AGENCY], { failing: new Set([RETAIL]) });
    const found = byId(await listAvailableAccounts("google_ads", "access", "developer"));
    for (const id of [R1, R2, OUTLET]) {
      expect(found.get(id)?.parentId, id).toBeUndefined();
      expect(found.get(id)).toMatchObject({ loginCustomerId: AGENCY, level: 2 });
    }
    expect(found.get(O1)).toMatchObject({ parentId: OUTLET, loginCustomerId: AGENCY });
    expect(found.get(T1)).toMatchObject({ parentId: TRAVEL });
  });

  it("places a client MCC the login also reaches directly under the agency, without giving it a route", async () => {
    google([AGENCY, TRAVEL], { extra: { [TRAVEL]: [row(TRAVEL, 0, true), row(T1, 1)] } });
    const accounts = await listAvailableAccounts("google_ads", "access", "developer");
    const found = byId(accounts);
    expect(found.get(TRAVEL)).toMatchObject({ directAccess: true, parentId: AGENCY });
    expect(found.get(T1)).toMatchObject({ parentId: TRAVEL });
    expect(found.get(TRAVEL)?.loginCustomerId).toBeUndefined();
  });

  it("asks nothing more of a single level MCC", async () => {
    const calls = google(["7000000001"], { extra: { "7000000001": [row("7000000001", 0, true), row("7000000002", 1, true), row("7000000003", 1)] } });
    const found = byId(await listAvailableAccounts("google_ads", "access", "developer"));
    expect(calls).toHaveLength(1);
    expect(found.get("7000000002")).toMatchObject({ parentId: "7000000001" });
    expect(found.get("7000000003")).toMatchObject({ parentId: "7000000001" });
  });
});

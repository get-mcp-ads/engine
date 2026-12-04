import { afterEach, describe, expect, it, vi } from "vitest";
import { listAvailableAccounts } from "./platform-accounts";

const ROOT = "1111111111", SUB = "2222222222", CLIENT = "3333333333";
const row = (id: string, level: number, manager = false) => ({ customerClient: {
  id, level: String(level), manager, status: "ENABLED", descriptiveName: `Account ${id}`,
} });
afterEach(() => vi.unstubAllGlobals());

describe("Google Ads nested MCC discovery", () => {
  it("keeps the root access route at every depth, including across report pages", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ resourceNames: [`customers/${ROOT}`] }))
      .mockResolvedValueOnce(Response.json({ results: [row(ROOT, 0, true), row(SUB, 1, true)], nextPageToken: "next" }))
      .mockImplementationOnce(async (_url, init) => {
        expect(JSON.parse(init.body).pageToken).toBe("next");
        return Response.json({ results: [row(CLIENT, 2), row("4444444444", 3)] });
      });
    vi.stubGlobal("fetch", fetcher);
    const accounts = await listAvailableAccounts("google_ads", "access", "developer");
    expect(accounts.find(a => a.id === ROOT)?.loginCustomerId).toBeUndefined();
    expect(accounts.find(a => a.id === SUB)).toMatchObject({ parentId: ROOT, loginCustomerId: ROOT });
    for (const id of [CLIENT, "4444444444"]) {
      expect(accounts.find(a => a.id === id)).toMatchObject({ loginCustomerId: ROOT });
      expect(accounts.find(a => a.id === id)?.parentId).toBeUndefined();
    }
  });

  it.each([true, false])("prefers direct access regardless of root traversal order (%s)", async directFirst => {
    const roots = directFirst ? [CLIENT, ROOT] : [ROOT, CLIENT];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes(":listAccessibleCustomers")) return Response.json({ resourceNames: roots.map(id => `customers/${id}`) });
      return Response.json({ results: url.includes(`/customers/${ROOT}/`)
        ? [row(ROOT, 0, true), row(CLIENT, 2)] : [row(CLIENT, 0)] });
    }));
    const accounts = await listAvailableAccounts("google_ads", "access", "developer");
    expect(accounts.find(a => a.id === CLIENT)?.loginCustomerId).toBeUndefined();
  });

  it("discards a partial hierarchy when the next page fails", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ resourceNames: [`customers/${ROOT}`] }))
      .mockResolvedValueOnce(Response.json({ results: [row(ROOT, 0, true), row(CLIENT, 2)], nextPageToken: "next" }))
      .mockResolvedValueOnce(Response.json({ error: "unavailable" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ results: [{ customer: { descriptiveName: "Root", manager: true } }] })));
    const accounts = await listAvailableAccounts("google_ads", "access", "developer");
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ id: ROOT, childrenUnavailable: expect.any(String) });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { listAvailableAccounts } from "./platform-accounts";

afterEach(() => vi.unstubAllGlobals());

describe("Google test account discovery", () => {
  it("keeps canceled sandbox managers and children, excludes canceled production accounts", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ resourceNames: ["customers/1111111111"] }))
      .mockImplementationOnce(async (_url, init) => {
        const query = JSON.parse(init.body).query;
        expect(query).toContain("customer_client.test_account");
        expect(query).not.toContain("WHERE customer_client.status = 'ENABLED'");
        return Response.json({ results: [
          { customerClient: { id: "1111111111", descriptiveName: "Test MCC", manager: true, level: "0", status: "CANCELED", testAccount: true } },
          { customerClient: { id: "2222222222", descriptiveName: "Sandbox EUR", level: "1", currencyCode: "EUR", status: "CANCELED", testAccount: true } },
          { customerClient: { id: "3333333333", descriptiveName: "Closed production", level: "1", status: "CANCELED", testAccount: false } },
          { customerClient: { id: "4444444444", descriptiveName: "Active production", level: "1", status: "ENABLED" } },
        ] });
      });
    vi.stubGlobal("fetch", fetchMock);
    const accounts = await listAvailableAccounts("google_ads", "fake-access", "fake-developer");
    expect(accounts.map(a => a.id).sort()).toEqual(["1111111111", "2222222222", "4444444444"]);
    expect(accounts.find(a => a.id === "2222222222")).toMatchObject({ parentId: "1111111111", currency: "EUR", detail: "222-222-2222 · Test account" });
    expect(accounts.find(a => a.id === "1111111111")).toMatchObject({ manager: true, detail: "111-111-1111 · manager · Test account" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

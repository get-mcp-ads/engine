import { afterEach, expect, it, vi } from "vitest";
import { listSnapchatAccounts } from "./accounts";
afterEach(() => vi.unstubAllGlobals());
it("reads all organization account pages, distinguishing real and test accounts", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ organizations: [{ organization: { id: "org", name: "Own" } }] }))
    .mockResolvedValueOnce(Response.json({ adaccounts: [{ adaccount: { id: "sandbox", name: "Test", test: true } }], paging: { next_link: "https://adsapi.snapchat.com/v1/organizations/org/adaccounts?cursor=2" } }))
    .mockResolvedValueOnce(Response.json({ adaccounts: [{ adaccount: { id: "real", name: "Real", test: false } }] }));
  vi.stubGlobal("fetch", fetcher);
  expect(await listSnapchatAccounts("token")).toMatchObject([{ id: "org", manager: true }, { id: "sandbox", detail: "sandbox · Test account" }, { id: "real", detail: "real · Production account" }]);
  expect(fetcher).toHaveBeenCalledTimes(3);
  for (const [, init] of fetcher.mock.calls) expect(init.redirect).toBe("error");
});
it.each(["https://evil.example/v1/organizations/org/adaccounts", "https://adsapi.snapchat.com/v1/organizations/another/adaccounts"])("rejects pagination outside the authorized resource: %s", async next_link => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ organizations: [{ organization: { id: "org" } }] }))
    .mockResolvedValueOnce(Response.json({ adaccounts: [], paging: { next_link } }));
  vi.stubGlobal("fetch", fetcher);
  await expect(listSnapchatAccounts("token")).rejects.toThrow("unsafe_pagination"); expect(fetcher).toHaveBeenCalledTimes(2);
});
it("does not call an unknown account environment production", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ organizations: [{ organization: { id: "org" } }] }))
    .mockImplementation(async () => Response.json({ adaccounts: [{ adaccount: { id: "unknown", name: "Unknown" } }] })));
  expect((await listSnapchatAccounts("token"))[1].detail).toContain("Environment not returned");
});

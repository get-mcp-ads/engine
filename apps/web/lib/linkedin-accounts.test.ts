import { afterEach, expect, it, vi } from "vitest";
import { listLinkedInAccounts } from "./linkedin-accounts";
afterEach(() => vi.unstubAllGlobals());
it("discovers all pages, deduplicates IDs and visibly identifies test accounts", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        elements: [
          {
            id: 520000002,
            name: "Test",
            currency: "EUR",
            test: true,
            status: "ACTIVE",
          },
        ],
        metadata: { nextPageToken: "opaque token" },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        elements: [
          { id: 520000002 },
          { id: 123, name: "Other", currency: "USD", status: "ACTIVE" },
        ],
      }),
    );
  vi.stubGlobal("fetch", fetcher);
  const rows = await listLinkedInAccounts("private-token");
  expect(rows).toHaveLength(2);
  expect(rows[0].detail).toContain("Test account");
  expect(fetcher.mock.calls[1][0]).toContain("pageToken=opaque+token");
  expect(rows).not.toHaveProperty("accessToken");
});
it("rejects incomplete discovery rather than silently authorizing a partial list", async () => {
  const fetcher = vi
    .fn()
    .mockImplementation(async () => Response.json({ elements: [], metadata: { nextPageToken: "same" } }));
  vi.stubGlobal("fetch", fetcher);
  await expect(listLinkedInAccounts("private-token")).rejects.toThrow(
    "incomplete",
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("does not follow provider-supplied paging URLs or expose provider errors/tokens", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        elements: [],
        paging: { links: [{ rel: "next", href: "https://evil.example" }] },
      }),
    );
  vi.stubGlobal("fetch", fetcher);
  expect(await listLinkedInAccounts("private-token")).toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockResolvedValueOnce(new Response("private-token", { status: 403 }));
  await expect(listLinkedInAccounts("private-token")).rejects.toThrow(
    "HTTP 403",
  );
});

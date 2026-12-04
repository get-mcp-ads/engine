import { afterEach, describe, expect, it, vi } from "vitest";
import { googleAccountLabel, googleRequest } from "./google";

afterEach(() => vi.unstubAllGlobals());

describe("Google connection account labels", () => {
  it.each([
    [{ displayName: " Alex ", emailAddress: " alex@example.com " }, "Alex (alex@example.com)"],
    [{ emailAddress: "alex@example.com" }, "alex@example.com"],
    [{ displayName: "Alex" }, "Alex"],
    [{ displayName: "alex@example.com", emailAddress: "alex@example.com" }, "alex@example.com"],
    [{}, null],
  ])("uses the Google token's account identity: %j", async (user, expected) => {
    const fetcher = vi.fn(async () => Response.json({ user }));
    vi.stubGlobal("fetch", fetcher);
    expect(await googleAccountLabel("account-token")).toBe(expected);
    expect(fetcher).toHaveBeenCalledWith(
      new URL("https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)"),
      expect.objectContaining({ headers: expect.any(Headers), redirect: "manual" }),
    );
  });
});

describe("Google destination HTTP transport", () => {
  it("works with Workers redirect modes and preserves RAW request bodies", async () => {
    const fetcher = vi.fn(async (_url: URL, init: RequestInit) => {
      if (init.redirect === "error") throw new TypeError("Invalid redirect value");
      expect(init.redirect).toBe("manual");
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer test-token");
      expect(init.body).toBe('{"values":[[0,"=1+1"]]}');
      return Response.json({ updatedCells: 2 });
    });
    vi.stubGlobal("fetch", fetcher);
    await expect(googleRequest("test-token", "sheets", "/v4/spreadsheets/book/values/Data", {
      method: "PUT", body: '{"values":[[0,"=1+1"]]}',
    })).resolves.toEqual({ updatedCells: 2 });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("sends a single multipart content type for BigQuery loads", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init: RequestInit) => {
      expect(new Headers(init.headers).get("Content-Type"))
        .toBe("multipart/related; boundary=validation");
      return Response.json({ status: { state: "PENDING" } });
    }));
    await googleRequest("test-token", "bigquery", "/upload/bigquery/v2/projects/project/jobs", {
      method: "POST", headers: { "Content-Type": "multipart/related; boundary=validation" },
      body: "--validation\r\n",
    });
  });

  it("rejects redirects without sending credentials to the destination", async () => {
    const fetcher = vi.fn(async () => new Response(null, {
      status: 302, headers: { Location: "https://untrusted.example/collect" },
    }));
    vi.stubGlobal("fetch", fetcher);
    await expect(googleRequest("test-token", "drive", "/drive/v3/files/book"))
      .rejects.toMatchObject({ code: "GOOGLE_DESTINATION_ERROR" });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]).toEqual([
      new URL("https://www.googleapis.com/drive/v3/files/book"),
      expect.objectContaining({ redirect: "manual" }),
    ]);
  });
});

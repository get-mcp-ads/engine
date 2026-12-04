import { describe, expect, it, vi } from "vitest";
import { brokenDestinations } from "../../src/media-plan/destinations";
import type { CampaignPlan } from "../../src/media-plan/translate";

const plan = (urls: Record<string, string>) => Object.entries(urls).map(([lineId, url]) => ({ adSets: [{ lineId, ads: [{ url }] }] })) as unknown as CampaignPlan[];

describe("Destinations checked before a proposal", () => {
  it("holds back a line whose page answers 404 or 410, and only that line", async () => {
    const pages: Record<string, number> = { "https://www.example.com/es?utm_source=google": 404, "https://www.example.com/?campaign=xmas": 200, "https://shop.example.com/old": 410 };
    const fetchPage = vi.fn(async (url: string | URL | Request) => new Response(null, { status: pages[String(url)] }));
    const broken = await brokenDestinations(plan({ es: "https://www.example.com/es?utm_source=google", fr: "https://www.example.com/?campaign=xmas", old: "https://shop.example.com/old" }), fetchPage as typeof fetch);
    expect([...broken.keys()].sort()).toEqual(["es", "old"]);
    expect(broken.get("es")).toContain("https://www.example.com/es answers 404");
  });

  it("does not hold back a page that refuses robots or is slow, and reads no local address", async () => {
    const fetchPage = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("slow")) throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      return new Response(null, { status: 403 });
    });
    const broken = await brokenDestinations(plan({ a: "https://guarded.example.com/", b: "https://slow.example.com/", c: "http://localhost:3000/", d: "http://10.0.0.1/" }), fetchPage as typeof fetch);
    expect(broken.size).toBe(0);
    expect(fetchPage.mock.calls.map(c => String(c[0])).sort()).toEqual(["https://guarded.example.com/", "https://slow.example.com/"]);
  });

  it("reads an App Store page without its country again under one, as a phone opens it", async () => {
    const fetchPage = vi.fn(async (url: string | URL | Request) => new Response(null, { status: String(url).includes("/us/app/") ? 200 : 404 }));
    const broken = await brokenDestinations(plan({ app: "http://itunes.apple.com/app/id427785176", us: "https://apps.apple.com/us/app/id1" }), fetchPage as typeof fetch);
    expect(fetchPage.mock.calls.map(c => String(c[0]))).toContain("https://apps.apple.com/us/app/id427785176");
    expect([...broken.keys()]).toEqual([]);
    const missing = await brokenDestinations(plan({ app: "https://apps.apple.com/app/id9" }), (async () => new Response(null, { status: 404 })) as typeof fetch);
    expect([...missing.keys()]).toEqual(["app"]);
  });

  it("holds back a page that cannot be reached at all", async () => {
    const broken = await brokenDestinations(plan({ gone: "https://no-such-host.example/" }), (async () => { throw new TypeError("fetch failed"); }) as typeof fetch);
    expect(broken.get("gone")).toContain("does not answer (fetch failed)");
  });
});

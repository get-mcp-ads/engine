import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";

const CONFIG = { accessToken: "test-token" } as const;

type ToolResult = { content: [{ type: "text"; text: string }]; isError?: boolean };

function metaTool(name: string) {
  const tool = collect("meta_ads", CONFIG).find((t) => t.name === name);
  if (!tool) throw new Error(`tool ${name} not found in the meta_ads registry`);
  return tool;
}

function parsePayload(result: ToolResult): Record<string, unknown> {
  expect(result.isError).not.toBe(true);
  return JSON.parse(result.content[0].text) as Record<string, unknown>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function lastFetchUrl(fetchMock: ReturnType<typeof vi.fn>): URL {
  const calls = fetchMock.mock.calls;
  return new URL(String(calls[calls.length - 1]?.[0]));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("meta_list_ad_images", () => {
  it("lists the image library with total, pagination and URL semantics", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        data: [
          {
            id: "act_123:2bca9b70",
            hash: "2bca9b703775eb9585dacbfbf9e5d23d",
            name: "788837840_1366854605438790_7470702657255197627_n.jpg",
            status: "ACTIVE",
            width: 1080,
            height: 1080,
            original_width: 1080,
            original_height: 1080,
            permalink_url: "https://www.facebook.com/ads/image/?d=AQIV",
            url: "https://scontent.xx.fbcdn.net/signed.jpg",
            url_128: "https://scontent.xx.fbcdn.net/signed_128.jpg",
            created_time: "2026-08-28T12:34:55+0000",
            updated_time: "2026-08-28T12:34:55+0000",
          },
        ],
        paging: { cursors: { after: "NEXT" }, next: "https://graph.facebook.com/next" },
        summary: { total_count: 4466 },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = (await metaTool("meta_list_ad_images").handler({
      adAccountId: "123",
      limit: 25,
    })) as ToolResult;
    const payload = parsePayload(result);

    const url = lastFetchUrl(fetchMock);
    expect(url.pathname).toBe("/v26.0/act_123/adimages");
    expect(url.searchParams.get("summary")).toBe("total_count");
    expect(url.searchParams.get("fields")).toContain("permalink_url");
    expect(url.searchParams.get("fields")).not.toContain("creatives");

    expect(payload.count).toBe(1);
    expect(payload.totalCount).toBe(4466);
    const images = payload.images as Record<string, unknown>[];
    expect(images[0].hash).toBe("2bca9b703775eb9585dacbfbf9e5d23d");
    expect(payload.paging).toBeTruthy();
    expect((payload.limitations as string[]).join(" ")).toContain("permalink_url");
    expect((payload.warnings as unknown[]).length).toBe(0);
  });

  it("requests creative usage and filters only when asked", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await metaTool("meta_list_ad_images").handler({
      adAccountId: "act_123",
      includeUsage: true,
      nameFilter: "hero.jpg",
      hashes: ["abc", "def"],
      minWidth: 600,
    });

    const url = lastFetchUrl(fetchMock);
    expect(url.searchParams.get("fields")).toContain("creatives");
    expect(url.searchParams.get("name")).toBe("hero.jpg");
    expect(url.searchParams.get("hashes")).toBe(JSON.stringify(["abc", "def"]));
    expect(url.searchParams.get("minwidth")).toBe("600");
  });

  it("turns a Graph error into a warning instead of failing", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            message: "Invalid OAuth access token.",
            type: "OAuthException",
            code: 190,
            fbtrace_id: "AbCdEf",
          },
        },
        400,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = (await metaTool("meta_list_ad_images").handler({
      adAccountId: "act_123",
    })) as ToolResult;
    const payload = parsePayload(result);

    expect(payload.count).toBe(0);
    const warnings = payload.warnings as Record<string, unknown>[];
    expect(warnings.length).toBe(1);
    expect(warnings[0].code).toBe(190);
    expect(warnings[0].area).toBe("ad_images");
  });
});

describe("meta_list_ad_videos", () => {
  const videoPayload = {
    data: [
      {
        id: "1826737761656139",
        title: "Ida - app - Square",
        status: {
          video_status: "ready",
          publishing_phase: { status: "complete" },
        },
        length: 27.622,
        created_time: "2026-08-27T15:33:36+0000",
        updated_time: "2026-08-27T15:33:36+0000",
        picture: "https://scontent.xx.fbcdn.net/thumb.jpg",
        permalink_url: "/23842525931110371/videos/1826737761656139/",
        source: "https://video.xx.fbcdn.net/raw.mp4?signature",
        thumbnails: {
          data: [
            { uri: "https://scontent.xx/small.jpg", width: 64, height: 64, is_preferred: false },
            { uri: "https://scontent.xx/pref.jpg", width: 720, height: 720, is_preferred: true },
            { uri: "https://scontent.xx/large.jpg", width: 1080, height: 1080, is_preferred: false },
          ],
        },
      },
    ],
    summary: { total_count: 1431 },
  };

  it("normalizes status, duration and thumbnails without exposing source by default", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(videoPayload));
    vi.stubGlobal("fetch", fetchMock);

    const result = (await metaTool("meta_list_ad_videos").handler({
      adAccountId: "123",
    })) as ToolResult;
    const payload = parsePayload(result);

    const url = lastFetchUrl(fetchMock);
    expect(url.pathname).toBe("/v26.0/act_123/advideos");
    expect(url.searchParams.get("fields")).not.toContain("source");

    const videos = payload.videos as Record<string, unknown>[];
    expect(videos[0].video_status).toBe("ready");
    expect(videos[0].duration_seconds).toBeCloseTo(27.622);
    expect(videos[0].thumbnail_count).toBe(3);
    expect((videos[0].thumbnail_preferred as Record<string, unknown>).width).toBe(720);
    expect((videos[0].thumbnail_largest as Record<string, unknown>).width).toBe(1080);
    expect(videos[0].source).toBeUndefined();
    expect(payload.totalCount).toBe(1431);
  });

  it("converts duration filters to milliseconds (v26 semantics verified live)", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await metaTool("meta_list_ad_videos").handler({
      adAccountId: "act_123",
      titleFilter: "Ida",
      minLengthSeconds: 5,
      maxLengthSeconds: 120,
    });

    const url = lastFetchUrl(fetchMock);
    expect(url.searchParams.get("title")).toBe("Ida");
    expect(url.searchParams.get("minlength")).toBe("5000");
    expect(url.searchParams.get("maxlength")).toBe("120000");
  });

  it("exposes source and requests it in the fields when includeSource is true", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(videoPayload));
    vi.stubGlobal("fetch", fetchMock);

    const result = (await metaTool("meta_list_ad_videos").handler({
      adAccountId: "act_123",
      includeSource: true,
    })) as ToolResult;
    const payload = parsePayload(result);

    expect(lastFetchUrl(fetchMock).searchParams.get("fields")).toContain("source");
    const videos = payload.videos as Record<string, unknown>[];
    expect(videos[0].source).toContain("video.xx.fbcdn.net");
  });
});

describe("meta_get_video_sources", () => {
  it("resolves each video on its own node (the ?ids= batch is deprecated in v26)", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const id = new URL(String(input)).pathname.split("/").pop();
      return jsonResponse({
        id,
        title: id === "111" ? "A" : "B",
        status: { video_status: "ready" },
        length: 10,
        source: `https://video.xx.fbcdn.net/${id}.mp4?sig`,
        picture: `https://scontent.xx/${id}.jpg`,
        thumbnails: { data: [{ uri: `https://scontent.xx/${id}-t.jpg`, width: 720, height: 720, is_preferred: true }] },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = (await metaTool("meta_get_video_sources").handler({
      adAccountId: "act_123",
      videoIds: ["111", "222", "111"],
    })) as ToolResult;
    const payload = parsePayload(result);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const calledPaths = fetchMock.mock.calls.map((call) => new URL(String(call[0])).pathname);
    expect(calledPaths).toEqual(["/v26.0/111", "/v26.0/222"]);
    for (const call of fetchMock.mock.calls) {
      const url = new URL(String(call[0]));
      expect(url.searchParams.get("ids")).toBeNull();
      expect(url.searchParams.get("fields")).toContain("source");
    }

    const videos = payload.videos as Record<string, unknown>[];
    expect(videos).toHaveLength(2);
    expect(videos.map((v) => v.id).sort()).toEqual(["111", "222"]);
    expect(videos.every((v) => typeof v.source === "string")).toBe(true);
    expect((payload.warnings as unknown[]).length).toBe(0);
  });

  it("fetches a Page video file through the Page token (chain verified live)", async () => {
    const fetchMock = vi.fn(async (input: unknown, init?: { headers?: Record<string, string> }) => {
      const url = new URL(String(input));
      const node = url.pathname.split("/").pop();
      const bearer = init?.headers?.Authorization ?? "";
      if (node === "111") {
        return jsonResponse({ id: "111", status: { video_status: "ready" }, source: "https://v/111.mp4" });
      }
      if (node === "51624954766") {
        return jsonResponse({ id: node, access_token: "page-secret-token" });
      }
      if (bearer === "Bearer page-secret-token") {
        return jsonResponse({ id: "222", status: { video_status: "ready" }, source: "https://v/222.mp4", from: { id: "51624954766", name: "Ma Page" } });
      }
      return jsonResponse({ id: "222", status: { video_status: "ready" }, picture: "https://s/222.jpg", from: { id: "51624954766", name: "Ma Page" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = (await metaTool("meta_get_video_sources").handler({
      adAccountId: "act_123",
      videoIds: ["111", "222"],
    })) as ToolResult;
    const payload = parsePayload(result);

    const videos = payload.videos as Record<string, unknown>[];
    expect(videos).toHaveLength(2);
    expect(videos.every((v) => typeof v.source === "string")).toBe(true);
    expect((videos[1].owner as Record<string, unknown>).id).toBe("51624954766");
    const warnings = payload.warnings as Record<string, unknown>[];
    expect(warnings.filter((w) => String(w.message).includes("no source"))).toHaveLength(0);
    expect(result.content[0].text).not.toContain("page-secret-token");
  });

  it("flags a video whose Page is not managed by the connection", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const node = new URL(String(input)).pathname.split("/").pop();
      if (node === "51624954766") {
        return jsonResponse({ error: { message: "(#200) Requires pages_show_list", type: "OAuthException", code: 200 } }, 400);
      }
      return jsonResponse({ id: "222", status: { video_status: "ready" }, picture: "https://s/222.jpg", from: { id: "51624954766", name: "Autre Page" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = (await metaTool("meta_get_video_sources").handler({
      adAccountId: "act_123",
      videoIds: ["222"],
    })) as ToolResult;
    const payload = parsePayload(result);

    const videos = payload.videos as Record<string, unknown>[];
    expect(videos[0].source).toBeUndefined();
    const warnings = payload.warnings as Record<string, unknown>[];
    expect(warnings.some((w) => w.code === 200)).toBe(true);
    expect(warnings.some((w) => String(w.message).includes("no source file"))).toBe(true);
  });

  it("caps at 10 videos per call and says so", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const id = new URL(String(input)).pathname.split("/").pop();
      return jsonResponse({ id, status: { video_status: "ready" }, source: `https://v/${id}.mp4` });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = (await metaTool("meta_get_video_sources").handler({
      adAccountId: "act_123",
      videoIds: Array.from({ length: 14 }, (_, i) => String(i + 1)),
    })) as ToolResult;
    const payload = parsePayload(result);

    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(payload.count).toBe(10);
    const warnings = payload.warnings as Record<string, unknown>[];
    expect(warnings.some((w) => String(w.message).includes("first 10"))).toBe(true);
  });

  it("responds cleanly when no ID is provided", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);

    const result = (await metaTool("meta_get_video_sources").handler({
      adAccountId: "act_123",
      videoIds: [],
    })) as ToolResult;
    const payload = parsePayload(result);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(payload.count).toBe(0);
    expect((payload.warnings as unknown[]).length).toBe(1);
  });
});

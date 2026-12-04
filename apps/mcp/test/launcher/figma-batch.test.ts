import { expect, it, vi } from "vitest";
import { figmaAssetMetadata, figmaAssetsMetadata, type FigmaFetch } from "@get-mcp-ads/db/figma";

const imageUrl = (id: string) => `https://s3-alpha-sig.figma.com/${encodeURIComponent(id)}.png`;
const selection = (id: number, file = "FileA", version = "version1") => ({ fileId: `${file}:${id}:1`, version });
function provider(options: {
  responseVersion?: string;
  invalidNode?: "missing" | "null" | "mismatched" | "invisible";
  invalidRender?: "missing" | "null" | "unsafe";
  size?: string;
  delayedHeads?: boolean;
} = {}) {
  let activeHeads = 0;
  let maxHeads = 0;
  const fetcher = vi.fn<FigmaFetch>(async (input, init) => {
    const url = new URL(input);
    if (url.hostname === "api.figma.com") {
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture-token");
      const ids = url.searchParams.get("ids")!.split(",");
      if (url.pathname.startsWith("/v1/files/")) {
        const nodes = Object.fromEntries(ids.map((id, index) => {
          if (index === 0 && options.invalidNode === "null") return [id, null];
          return [id, { document: {
            id: index === 0 && options.invalidNode === "mismatched" ? "999:999" : id,
            name: `Creative ${id}`, type: "FRAME",
            visible: !(index === 0 && options.invalidNode === "invisible"),
            absoluteBoundingBox: { width: 1080, height: 1080 },
          } }];
        }));
        if (options.invalidNode === "missing") delete nodes[ids[0]];
        return Response.json({ version: options.responseVersion ?? url.searchParams.get("version"), nodes });
      }
      expect(url.pathname).toMatch(/^\/v1\/images\//);
      const images: Record<string, string | null> = Object.fromEntries(ids.map(id => [id, imageUrl(id)]));
      if (options.invalidRender === "null") images[ids[0]] = null;
      if (options.invalidRender === "missing") delete images[ids[0]];
      if (options.invalidRender === "unsafe") images[ids[0]] = "https://example.test/private";
      return Response.json({ images });
    }
    expect(url.hostname).toBe("s3-alpha-sig.figma.com");
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    expect(init.redirect).toBe("manual");
    expect(init.method).toBe("HEAD");
    activeHeads++;
    maxHeads = Math.max(maxHeads, activeHeads);
    if (options.delayedHeads) await new Promise(resolve => setTimeout(resolve, 2));
    activeHeads--;
    return new Response(null, { headers: { "content-length": options.size ?? "2048" } });
  });
  return { fetcher, maxHeads: () => maxHeads };
}
const apiCalls = (fetcher: ReturnType<typeof provider>["fetcher"]) =>
  fetcher.mock.calls.map(([input]) => new URL(input)).filter(url => url.hostname === "api.figma.com");

it("uses one nodes read and one PNG render for a same-file/version batch", async () => {
  const { fetcher } = provider();
  const selected = [selection(3), selection(1), selection(2)];
  const result = await figmaAssetsMetadata("fixture-token", selected, fetcher);
  expect(result.map(item => item.id)).toEqual(selected.map(item => item.fileId));
  const calls = apiCalls(fetcher);
  expect(calls.map(url => url.pathname)).toEqual(["/v1/files/FileA/nodes", "/v1/images/FileA"]);
  for (const url of calls) {
    expect(url.searchParams.get("ids")).toBe("3:1,1:1,2:1");
    expect(url.searchParams.get("version")).toBe("version1");
  }
  expect(calls[1].searchParams.get("format")).toBe("png");
  expect(calls[1].searchParams.get("scale")).toBe("1");
  expect(result[0]).toEqual({
    id: "FileA:3:1", name: "Creative 3:1.png", mimeType: "image/png",
    byteLength: 2048, folder: false, version: "version1", exportUrl: imageUrl("3:1"),
  });
  expect(fetcher).toHaveBeenCalledTimes(5);
});

it("groups file versions separately and restores interleaved input order", async () => {
  const { fetcher } = provider();
  const selected = [selection(1), selection(2, "FileB"), selection(3), selection(1, "FileA", "version2"), selection(4, "FileB")];
  const result = await figmaAssetsMetadata("fixture-token", selected, fetcher);
  expect(result.map(item => ({ fileId: item.id, version: item.version }))).toEqual(selected);
  const calls = apiCalls(fetcher);
  expect(calls).toHaveLength(6);
  expect(calls.filter(url => url.pathname.endsWith("/nodes")).map(url => ({
    file: url.pathname.split("/")[3], ids: url.searchParams.get("ids"), version: url.searchParams.get("version"),
  }))).toEqual([
    { file: "FileA", ids: "1:1,3:1", version: "version1" },
    { file: "FileB", ids: "2:1,4:1", version: "version1" },
    { file: "FileA", ids: "1:1", version: "version2" },
  ]);
});

it("chunks each file version at 50 IDs and limits simultaneous storage probes to three", async () => {
  const { fetcher, maxHeads } = provider({ delayedHeads: true });
  const selected = Array.from({ length: 51 }, (_, i) => selection(i + 1));
  const result = await figmaAssetsMetadata("fixture-token", selected, fetcher);
  expect(result).toHaveLength(51);
  const calls = apiCalls(fetcher);
  expect(calls).toHaveLength(4);
  expect(calls.map(url => url.searchParams.get("ids")!.split(",").length)).toEqual([50, 50, 1, 1]);
  expect(maxHeads()).toBe(3);
  expect(fetcher).toHaveBeenCalledTimes(55);
});

it("deduplicates provider requests while preserving repeated input entries", async () => {
  const { fetcher } = provider();
  const result = await figmaAssetsMetadata("fixture-token", [selection(1), selection(1)], fetcher);
  expect(result).toHaveLength(2);
  expect(result[0]).toEqual(result[1]);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(apiCalls(fetcher).every(url => url.searchParams.get("ids") === "1:1")).toBe(true);
});

it.each(["missing", "null", "mismatched", "invisible"] as const)(
  "refuses a %s node before rendering any selected image", async invalidNode => {
    const { fetcher } = provider({ invalidNode });
    await expect(figmaAssetsMetadata("fixture-token", [selection(1), selection(2)], fetcher))
      .rejects.toMatchObject({ code: "SOURCE_ACCESS" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it.each(["missing", "null", "unsafe"] as const)(
  "refuses a %s render before requesting any image storage", async invalidRender => {
    const { fetcher } = provider({ invalidRender });
    await expect(figmaAssetsMetadata("fixture-token", [selection(1), selection(2)], fetcher))
      .rejects.toMatchObject({ code: "SOURCE_RENDER" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

it("refuses a version mismatch before render and download", async () => {
  const { fetcher } = provider({ responseVersion: "version-other" });
  await expect(figmaAssetsMetadata("fixture-token", [selection(1)], fetcher))
    .rejects.toMatchObject({ code: "SOURCE_CHANGED", status: 409 });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each(["0", "11", "20000001", "invalid", "1.5"])("rejects an invalid export size %s", async size => {
  const { fetcher } = provider({ size });
  await expect(figmaAssetsMetadata("fixture-token", [selection(1)], fetcher))
    .rejects.toMatchObject({ code: "MEDIA_SIZE" });
});

it("validates selection count and every identifier before issuing provider requests", async () => {
  const { fetcher } = provider();
  await expect(figmaAssetsMetadata("fixture-token", Array.from({ length: 201 }, (_, i) => selection(i)), fetcher))
    .rejects.toMatchObject({ code: "MEDIA_SIZE" });
  await expect(figmaAssetsMetadata("fixture-token", [selection(1), { fileId: "https://example.test/", version: "v1" }], fetcher))
    .rejects.toMatchObject({ code: "SOURCE_LINK" });
  await expect(figmaAssetsMetadata("fixture-token", [selection(1), { ...selection(2), version: "v1&other" }], fetcher))
    .rejects.toMatchObject({ code: "SOURCE_METADATA" });
  expect(fetcher).not.toHaveBeenCalled();
  await expect(figmaAssetsMetadata("fixture-token", [], fetcher)).resolves.toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
});

it("keeps the scalar metadata API free of temporary export URLs", async () => {
  const { fetcher } = provider();
  const result = await figmaAssetMetadata("fixture-token", "FileA:1:1", "version1", fetcher);
  expect(result).not.toHaveProperty("exportUrl");
  expect(result).toMatchObject({ id: "FileA:1:1", mimeType: "image/png", byteLength: 2048 });
});

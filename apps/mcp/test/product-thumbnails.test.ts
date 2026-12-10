import { describe, expect, it, vi } from "vitest";
import { PRODUCT_THUMBNAIL_PATH, openProductThumbnail, sealProductThumbnail } from "../src/product-thumbnails";
import { PRODUCT_THUMBNAIL_HEADERS, handleProductThumbnail, productImageUrl, publicImageUrl } from "../src/product-thumbnails-http";
import { productSetResourceDomains } from "../src/product-set-app";
import type { Sql } from "../src/db";
import type { ConnectionRecord } from "../src/credentials";

vi.mock("../src/credentials", async (original) => ({ ...(await original<typeof import("../src/credentials")>()), configFor: async () => ({ accessToken: "meta-token" }) }));

const KEY = "b".repeat(64);
const env = { TOKEN_ENCRYPTION_KEY: KEY, MCP_ISSUER: "https://mcp.getmcpads.com" };
const SCOPE = {
  orgId: "11111111-1111-4111-8111-111111111111", workspaceId: "33333333-3333-4333-8333-333333333333", userId: "22222222-2222-4222-8222-222222222222",
  accountId: "act_7004000000000004", catalogId: "7002000000000002", productId: "7005000000000005",
};
const GRANT = { ...SCOPE, accountId: "7004000000000004", expires: Date.now() + 60_000 };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const image = (bytes: Uint8Array, type: string, extra: Record<string, string> = {}) => new Response(bytes, { status: 200, headers: { "content-type": type, ...extra } });

function meta(options: { catalog?: string; catalogBusiness?: string; accountBusiness?: string; shared?: string[]; imageUrl?: string; cdn?: (url: string) => Response } = {}) {
  const calls: string[] = [];
  const fetcher = vi.fn(async function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    const url = new URL(String(input));
    calls.push(url.href);
    if (url.hostname === "graph.facebook.com") {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer meta-token");
      if (url.pathname.endsWith(`/${SCOPE.productId}`)) return json({ id: SCOPE.productId, image_url: options.imageUrl ?? "http://static.shop.example/p/1.jpg", product_catalog: { id: options.catalog ?? SCOPE.catalogId, business: { id: options.catalogBusiness ?? "777" } } });
      if (url.pathname.endsWith("/act_7004000000000004")) return json({ id: "act_7004000000000004", business: { id: options.accountBusiness ?? "777" } });
      if (url.pathname.endsWith("/client_product_catalogs")) return json({ data: (options.shared ?? []).map((id) => ({ id })) });
      return json({ error: { message: "unknown" } }, 400);
    }
    return (options.cdn ?? (() => image(JPEG, "image/jpeg")))(url.href);
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}
const io = (fetcher: typeof fetch) => ({ fetcher, deadline: Date.now() + 15_000, now: Date.now, trace: [] as string[] });

describe("product thumbnail links", () => {
  it("seal identifiers, never an address, and open only for this purpose and key", async () => {
    const link = (await sealProductThumbnail(SCOPE, env))!;
    expect(link.startsWith(`https://mcp.getmcpads.com${PRODUCT_THUMBNAIL_PATH}`)).toBe(true);
    expect(link).not.toContain("shop.example");
    const token = link.slice(`https://mcp.getmcpads.com${PRODUCT_THUMBNAIL_PATH}`.length);
    expect(await openProductThumbnail(token, env)).toMatchObject({ accountId: "7004000000000004", catalogId: SCOPE.catalogId, productId: SCOPE.productId });
    expect(await openProductThumbnail(token, { TOKEN_ENCRYPTION_KEY: "c".repeat(64) })).toBeNull();
    expect(await openProductThumbnail(token, env, Date.now() + 8 * 24 * 3600 * 1000)).toBeNull();
    expect(await sealProductThumbnail({ ...SCOPE, productId: "x" }, env)).toBeNull();
    expect(await sealProductThumbnail(SCOPE, { TOKEN_ENCRYPTION_KEY: "short" })).toBeNull();
  });

  it("accept public image hosts only, and upgrade http to https", () => {
    expect(publicImageUrl("http://static.store.example/media/1.jpg")?.href).toBe("https://static.store.example/media/1.jpg");
    for (const bad of ["https://127.0.0.1/a.jpg", "https://[::1]/a.jpg", "https://localhost/a.jpg", "https://printer.local/a.jpg", "https://a.example:8443/a.jpg", "https://u:p@a.example/a.jpg", "ftp://a.example/a.jpg", "https://intranet/a.jpg", "javascript:alert(1)", "https://localhost./a.jpg", "https://x.internal./a.jpg", "https://shop.example./a.jpg"]) {
      expect(publicImageUrl(bad), bad).toBeNull();
    }
  });

  it("reads the product's image only when its catalog is the grant's and belongs to the account's Business", async () => {
    expect((await productImageUrl(GRANT, { accessToken: "meta-token" }, io(meta().fetcher)))?.href).toBe("https://static.shop.example/p/1.jpg");
    expect(await productImageUrl(GRANT, { accessToken: "meta-token" }, io(meta({ catalog: "1" }).fetcher))).toBeNull();
    expect(await productImageUrl(GRANT, { accessToken: "meta-token" }, io(meta({ catalogBusiness: "888" }).fetcher))).toBeNull();
    expect((await productImageUrl(GRANT, { accessToken: "meta-token" }, io(meta({ catalogBusiness: "888", shared: [SCOPE.catalogId] }).fetcher)))?.hostname).toBe("static.shop.example");
    expect(await productImageUrl(GRANT, { accessToken: "meta-token" }, io(meta({ imageUrl: "https://10.0.0.1/x.jpg" }).fetcher))).toBeNull();
  });
});

describe("GET /products/thumbnails/<token>", () => {
  const sql = {} as Sql;
  const rights = async () => ({ platform: "meta_ads" } as unknown as ConnectionRecord);
  const admit = async () => true;
  const get = async (path: string, options: Parameters<typeof handleProductThumbnail>[4] = {}, method = "GET", db: Sql | null = sql) => {
    const request = new Request(`https://mcp.getmcpads.com${path}`, { method });
    return handleProductThumbnail(request, new URL(request.url), db, env as never, { rights, admit, ...options });
  };
  const path = async () => new URL((await sealProductThumbnail(SCOPE, env))!).pathname;

  it("serves the merchant's bitmap with our own headers only", async () => {
    const m = meta({ cdn: () => image(JPEG, "image/jpeg", { "set-cookie": "a=b" }) });
    const response = (await get(await path(), { fetcher: m.fetcher }))!;
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("set-cookie")).toBeNull();
    for (const [k, v] of Object.entries(PRODUCT_THUMBNAIL_HEADERS)) expect(response.headers.get(k)).toBe(v);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(JPEG);
    expect(m.calls.at(-1)).toBe("https://static.shop.example/p/1.jpg");
  });

  it("answers a bare 404 for anything else, and 429 when busy", async () => {
    const m = meta();
    expect((await get(`${PRODUCT_THUMBNAIL_PATH}garbage`, { fetcher: m.fetcher }))!.status).toBe(404);
    expect((await get(await path(), { fetcher: m.fetcher }, "POST"))!.status).toBe(404);
    expect((await get(`${await path()}?x=1`, { fetcher: m.fetcher }))!.status).toBe(404);
    expect((await get(await path(), { fetcher: m.fetcher, rights: async () => null }))!.status).toBe(404);
    expect((await get(await path(), { fetcher: meta({ cdn: () => image(new TextEncoder().encode("<svg/>"), "image/svg+xml") }).fetcher }))!.status).toBe(404);
    expect((await get(await path(), { fetcher: meta({ cdn: () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example" } }) }).fetcher }))!.status).toBe(404);
    expect((await get(await path(), { fetcher: m.fetcher }, "GET", null))!.status).toBe(404);
    expect((await get(await path(), { fetcher: m.fetcher, admit: async () => false }))!.status).toBe(429);
    expect(await get("/other")).toBeNull();
  });

  it("lets the card load from the Worker's origin", () => {
    expect(productSetResourceDomains(env)).toContain("https://mcp.getmcpads.com");
    expect(productSetResourceDomains(env)).toContain("https://*.fbcdn.net");
  });
});

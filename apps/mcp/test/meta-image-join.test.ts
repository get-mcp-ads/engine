import { afterEach, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { png } from "./launcher/fixtures";

const jpeg = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQ==";
const tool = () => collect("meta_ads", { accessToken: "fixture" }).find(t => t.name === "meta_upload_ad_image")!;
const upload = async (bytesBase64: string) => tool().handler({ adAccountId: "act_123", bytesBase64, confirm: true }) as Promise<any>;
const data = (r: any) => JSON.parse(r.content[0].text);
type Post = { files: string[]; bytes: string | null };
function meta(answer: (post: Post) => Response) {
  const posts: Post[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input, init: RequestInit = {}) => {
    if (init.method !== "POST") return Response.json({ id: "act_123", currency: "EUR" });
    const body = init.body, files = body instanceof FormData ? [...body.keys()] : [];
    const post = { files, bytes: body instanceof FormData ? null : new URLSearchParams(String(body)).get("bytes") };
    posts.push(post);
    return answer(post);
  }));
  return posts;
}
const hashes = (post: Post) => Response.json({ images: Object.fromEntries(post.files.map((f, k) => [f, { hash: `hash-${k}`, name: f }])) });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("sends images uploaded at the same time in one Meta request and gives each its own hash", async () => {
  const posts = meta(post => post.files.length ? hashes(post) : Response.json({ images: { bytes: { hash: "alone" } } }));
  const results = await Promise.all([upload(png), upload(jpeg), upload(png)]);
  expect(posts).toHaveLength(1);
  expect(posts[0].files).toHaveLength(3);
  expect(results.map(r => data(r).result.images.bytes.hash).sort()).toEqual(["hash-0", "hash-1", "hash-2"]);
  expect(results.every(r => data(r).applied === true)).toBe(true);
});

it("keeps a lone upload as before, with its bytes", async () => {
  const posts = meta(() => Response.json({ images: { bytes: { hash: "alone" } } }));
  const r = await upload(png);
  expect(posts).toEqual([{ files: [], bytes: png }]);
  expect(data(r).result.images.bytes.hash).toBe("alone");
});

it("sends again on its own an image the joined answer does not return, which Meta keeps once", async () => {
  const posts = meta(post => post.files.length ? Response.json({ images: { [post.files[0]]: { hash: "joined" } } }) : Response.json({ images: { bytes: { hash: "alone" } } }));
  const results = await Promise.all([upload(png), upload(jpeg)]);
  expect(posts.map(p => p.files.length)).toEqual([2, 0]);
  expect(results.map(r => data(r).result.images.bytes.hash).sort()).toEqual(["alone", "joined"]);
});

it("sends each image on its own after a server error on the joined request", async () => {
  const posts = meta(post => post.files.length ? Response.json({ error: { message: "Service temporarily unavailable", code: 2, is_transient: true } }, { status: 500 }) : Response.json({ images: { bytes: { hash: "alone" } } }));
  const results = await Promise.all([upload(png), upload(jpeg)]);
  expect(posts.map(p => p.files.length)).toEqual([2, 0, 0]);
  expect(results.every(r => data(r).applied === true)).toBe(true);
});

it("waits on a Meta rate refusal for every joined image, sending nothing more", async () => {
  const posts = meta(() => Response.json({ error: { message: "User request limit reached", code: 17 } }, { status: 400 }));
  const results = await Promise.all([upload(png), upload(jpeg)]);
  expect(posts).toHaveLength(1);
  expect(results.every(r => r._meta?.providerNotApplied === "rate_limited")).toBe(true);
});

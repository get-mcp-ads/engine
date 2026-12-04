import { afterEach, expect, it, vi } from "vitest";
import { bindAttachments, importAssets, publicHttps } from "../../src/launcher/media";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { memoryStore, metaPlan, png } from "./fixtures";
afterEach(() => vi.unstubAllGlobals());
it("freezes imported user attachments and never sends credentials", async () => {
  const plan = metaPlan(); plan.assets[0] = { id: "hero", name: "Photo.png", mimeType: "image/png", url: "https://files.example.com/photo.png" };
  const fetcher = vi.fn(async () => new Response(Buffer.from(png, "base64"), { headers: { "content-type": "application/octet-stream" } })); vi.stubGlobal("fetch", fetcher);
  const saved = await importAssets(plan, { LAUNCHER_MEDIA_HOSTS: "files.example.com" });
  expect(saved.assets[0].bytesBase64).toBe(png); expect(saved.assets[0].url).toBeUndefined();
  expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: "manual", headers: { accept: "image/png" } });
});
it("blocks unknown hosts, private URLs, credentials, redirects off the allowlist and forged MIME", async () => {
  for (const url of ["http://example.com/a", "https://127.0.0.1/a", "https://[::1]/a", "https://foo.local/a", "https://u:p@example.com/a", "https://example.com:444/a"]) expect(() => publicHttps(url)).toThrow();
  const plan = metaPlan(); plan.assets[0] = { id: "hero", name: "Photo.png", mimeType: "image/png", url: "https://files.example.com/a" };
  const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://private.example.org/a" } })); vi.stubGlobal("fetch", fetcher);
  await expect(importAssets(plan, {})).rejects.toThrow("not configured"); expect(fetcher).not.toHaveBeenCalled();
  await expect(importAssets(plan, { LAUNCHER_MEDIA_HOSTS: "files.example.com" })).rejects.toThrow("not configured"); expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockImplementation(async () => new Response("<html>injected</html>", { headers: { "content-type": "image/png" } }));
  await expect(importAssets(plan, { LAUNCHER_MEDIA_HOSTS: "files.example.com" })).rejects.toThrow("bytes do not match");
});
it("imports host file parameters once, freezes bytes and preserves retries after URL rotation", async () => {
  const plan = metaPlan(); plan.assets[0] = { id: "hero", name: "Attachment.png", mimeType: "image/png", fileId: "file-hero" };
  const files = [{ file_id: "file-hero", download_url: "https://files.oaiusercontent.com/attachment?temporary=1" }];
  const fetcher = vi.fn(async () => new Response(Buffer.from(png, "base64"), { headers: { "content-type": "image/png" } })); vi.stubGlobal("fetch", fetcher);
  const { store } = await memoryStore(metaPlan());
  const deps = { store, account: { orgId: "test", clerkUserId: "user", plan: "enterprise" as const, dev: true, orgCreatedAt: "2026-01-01" }, env: {}, accessible: vi.fn(), call: vi.fn() };
  const args = { requestId: crypto.randomUUID(), plan, files };
  const view = await launcherWorkspace("prepare_campaign_launch", args, deps) as any;
  const saved = await store.read(view.id);
  expect(saved.plan.assets[0]).toMatchObject({ bytesBase64: png }); expect(saved.plan.assets[0]).not.toHaveProperty("fileId"); expect(saved.plan.assets[0]).not.toHaveProperty("url");
  expect(JSON.stringify(view)).not.toContain("temporary=1"); expect(JSON.stringify(view)).not.toContain(png);
  const retried = await launcherWorkspace("prepare_campaign_launch", { ...args, files: [{ ...files[0], download_url: "https://files.oaiusercontent.com/attachment?temporary=2" }] }, deps) as any;
  expect(retried.id).toBe(view.id); expect(fetcher).toHaveBeenCalledTimes(1); expect(deps.call).not.toHaveBeenCalled();
  expect(() => bindAttachments(plan, [])).toThrow("Missing host attachment");
  expect(() => bindAttachments(plan, [{ ...files[0], mime_type: "video/mp4" }])).toThrow("MIME differs");
});

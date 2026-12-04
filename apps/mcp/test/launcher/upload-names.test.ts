import { expect, it } from "vitest";
import { uniqueTikTokNames } from "../../src/launcher/upload-names";

const plan = () => ({ targets: [
  { id: "tiktok", platform: "tiktok_ads", steps: [
    { id: "up_m_f0bcf218", tool: "tiktok_upload_ad_video", arguments: { fileUrl: { $asset: "m_f0bcf218", field: "url" }, fileName: "GMA_Hero_9x16_3-4786.mp4" } },
    { id: "c0", tool: "tiktok_create_campaign_advanced", arguments: { configuration: { campaign_name: "FR" } } },
  ] },
  { id: "meta", platform: "meta_ads", steps: [{ id: "up", tool: "meta_upload_ad_video", arguments: { fileName: "GMA_Hero_9x16_3-4786.mp4" } }] },
] });
const name = (p: ReturnType<typeof plan>) => p.targets[0].steps[0].arguments.fileName as string;

it("gives each TikTok upload a name of its own, stable for the same request and kept readable", async () => {
  const a = await uniqueTikTokNames(plan(), (targetId, stepId) => ({ mediaPlanRequest: "r1", targetId, stepId }));
  const again = await uniqueTikTokNames(plan(), (targetId, stepId) => ({ mediaPlanRequest: "r1", targetId, stepId }));
  const other = await uniqueTikTokNames(plan(), (targetId, stepId) => ({ mediaPlanRequest: "r2", targetId, stepId }));
  expect(name(a)).toMatch(/^GMA_Hero_9x16_3-4786-[0-9a-f]{32}\.mp4$/);
  expect(name(again)).toBe(name(a));
  expect(name(other)).not.toBe(name(a));
  expect(a.targets[0].steps[1].arguments).toEqual(plan().targets[0].steps[1].arguments);
  expect(a.targets[1].steps[0].arguments.fileName).toBe("GMA_Hero_9x16_3-4786.mp4");
});

it("cuts a long name to TikTok's 100 characters, keeping the suffix and the extension", async () => {
  const p = plan();
  p.targets[0].steps[0].arguments.fileName = "x".repeat(120) + ".mp4";
  const out = name(await uniqueTikTokNames(p, () => ({ r: 1 })));
  expect(out.length).toBe(100);
  expect(out.endsWith(".mp4")).toBe(true);
});

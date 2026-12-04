import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose, type ResolvedAccount } from "../../src/media-plan/compose";
import { documentSchema, type PlanDocument } from "../../src/media-plan/document";
import { translate, type AccountFacts } from "../../src/media-plan/translate";

const SAMPLES = new URL("../fixtures/media-plan-samples/", import.meta.url);
export const DEMO_PLANS = { multisources: "media-plan-demo-multisources.json", blackFriday: "media-plan-demo-black-friday.json", acquisition: "media-plan-demo-acquisition.json", winter: "media-plan-demo-winter.json", spring: "media-plan-demo-spring.json", t1: "media-plan-demo-q1-2027.json", t2: "media-plan-demo-q2-2027.json", metaQ3: "media-plan-demo-meta-q3-2027.json", metaQ4: "media-plan-demo-meta-q4-2027.json" } as const;

export const mediaId = (fileName: string) => {
  const h = createHash("sha256").update(fileName).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const BYTES: Record<string, number> = {
  "GMA_Hero_9x16.mp4": 2_582_779, "GMA_Hero_4x5.mp4": 2_962_299, "GMA_Hero_1x1.mp4": 3_078_687, "GMA_Hero_16x9.mp4": 3_011_148, "GMA_Hero_2x3.mp4": 2_980_598,
  "GMA_Static_9x16.jpg": 60_303, "GMA_Static_4x5.jpg": 69_103, "GMA_Static_1x1.jpg": 60_936, "GMA_Static_16x9.jpg": 67_470, "GMA_Static_2x3.jpg": 65_870,
  "GMA_Static_1.91x1.jpg": 29_819, "GMA_Logo_1x1.png": 51_321, "GMA_Logo_4x1.png": 23_776,
  "Harrington_Stores_a49468077c78.jpg": 67_949, "image-proxy (1).mp4": 3_978_326,
};

const DRIVE: Record<string, string> = {
  "1SO9ixNDVOAuzu1V14Z5aC7BNT_6IYSDp": "GMA_Hero_16x9.mp4", "1sxiC3tZuPBhkYQXVTnZcSnbjRS0EQrGk": "GMA_Hero_9x16.mp4", "1NMu2jELY3Pz76qbJfxaqKJ3qEAbActAD": "GMA_Hero_4x5.mp4",
  "1q6OY_sE91gs05pg87qQwW2a7JkKP5KQD": "GMA_Hero_2x3.mp4", "1zMYURncIzXeyY6NUO6ZRL36OMMXHeESf": "GMA_Hero_1x1.mp4", "1NlhaGDfWrcXinsXCrRXQhBgWzdmjuPGx": "GMA_Logo_1x1.png",
  "1RtZ7jsqpV2x_J4-8WQPSjAd7aK9RPgQl": "GMA_Logo_4x1.png", "EXAMPLE_DEMO_FILE_000000000000002": "GMA_Static_1.91x1.jpg", "1EtV1wQt3C5rJ2LWAhtFPW9GW9nqSjzJP": "GMA_Static_9x16.jpg",
  "EXAMPLE_DEMO_FILE_000000000000004": "GMA_Static_2x3.jpg", "EXAMPLE_DEMO_FILE_000000000000003": "GMA_Static_4x5.jpg", "EXAMPLE_DEMO_FILE_000000000000001": "GMA_Static_1x1.jpg",
  "1sa_Aso1m-__OnQE5L6EpHJ-qqF6-gFMy": "GMA_Static_16x9.jpg",
};
const FRAME: Record<string, string> = {
  "e6232027-273d-42b6-a7a6-eaab3f66b09b": "GMA_Hero_16x9.mp4", "9359695f-30ef-4060-8646-563dd80dcd40": "GMA_Hero_9x16.mp4", "d6a9de94-6c93-4634-8ec2-487b09b3fdc6": "GMA_Hero_4x5.mp4",
  "035efe83-19cd-4641-9097-2b416d84fea4": "GMA_Hero_2x3.mp4", "4884e65a-a654-4ca7-8ada-699db990d7b1": "GMA_Hero_1x1.mp4", "a8940f68-5037-478b-84a4-5d00a4c0125a": "GMA_Logo_1x1.png",
  "cfc80ab8-89be-4ed2-8ff9-f564d844a7b9": "GMA_Static_1.91x1.jpg", "2fc588a0-6e89-4376-aadc-a8e1d023229e": "GMA_Static_9x16.jpg", "249aacc8-464e-4ee6-8328-206d49df48d6": "GMA_Static_2x3.jpg",
  "021d0a24-dbf6-4956-87da-d345582df279": "GMA_Static_4x5.jpg", "5e231382-9d99-43ee-a0a7-9828898456ad": "GMA_Static_1x1.jpg", "a6629b1a-f9ea-4830-abb3-40b4c34a0ddb": "GMA_Static_16x9.jpg",
  "87842b23-5211-4caf-b1f4-7ad68070ee4b": "Harrington_Stores_a49468077c78.jpg", "783e850e-3932-4fd3-8efb-2031247780ec": "image-proxy (1).mp4",
};
const fileOf = (url: string) => new URL(url).searchParams.get("preview") ?? DRIVE[url.match(/\/file\/d\/([^/]+)/)?.[1] ?? ""] ?? FRAME[url.match(/\/view\/([^/?]+)/)?.[1] ?? ""];
const coverOf = (video: string) => video.startsWith("GMA_Hero_") ? video.replace("GMA_Hero_", "GMA_Static_").replace(".mp4", ".jpg") : "Harrington_Stores_a49468077c78.jpg";

export function multisources(plan: keyof typeof DEMO_PLANS = "multisources") {
  const doc: PlanDocument = documentSchema.parse(JSON.parse(readFileSync(new URL(DEMO_PLANS[plan], SAMPLES), "utf8")));
  for (const a of doc.accounts) a.status = "resolved";
  for (const c of doc.creatives) {
    if (c.source.kind !== "link") continue;
    const name = fileOf(c.source.url);
    const ratio = (n: string) => n.match(/_(\d+(?:\.\d+)?)x(\d+)\./)?.slice(1, 3).join(":");
    const image = (n: string) => ({ kind: "image" as const, mimeType: n.endsWith(".png") ? "image/png" as const : "image/jpeg" as const, name: n, mediaId: mediaId(n), byteLength: BYTES[n], ...(ratio(n) ? { ratio: ratio(n) } : {}) });
    c.files = c.format === "video"
      ? [{ role: "main", kind: "video", mimeType: "video/mp4", name, mediaId: mediaId(name), byteLength: BYTES[name] }, { role: "cover", ...image(coverOf(name)) }]
      : c.format === "carousel" ? (c.notes?.match(/GMA_(?:Static|Logo)_[\d.]+x\d+\.(?:jpg|png)/g) ?? ["GMA_Static_1x1.jpg", "GMA_Static_4x5.jpg", "GMA_Static_1.91x1.jpg"]).map(n => ({ role: "main" as const, ...image(n) }))
      : [{ role: "main", ...image(name) }];
  }
  const facts: AccountFacts[] = doc.accounts.map(a => ({ accountRef: a.id, accountId: a.accountId!, accountName: a.accountName, currency: "EUR", timezone: "Europe/Paris",
    pixelsAccessible: [a.tracking.metaPixelId, a.tracking.tiktokPixelCode].filter((x): x is string => !!x) }));
  const accounts: ResolvedAccount[] = doc.accounts.map(a => ({ accountRef: a.id, platform: a.platform, accountId: a.accountId!, currency: "EUR" }));
  return { doc, facts, accounts };
}

export function composeMultisources(platforms?: string[], edit?: (doc: PlanDocument) => void, plan: keyof typeof DEMO_PLANS = "multisources", now?: number) {
  const { doc, facts, accounts } = multisources(plan);
  edit?.(doc);
  const t = translate(doc, facts, { now });
  const campaigns = platforms ? t.campaigns.filter(c => platforms.includes(c.platform)) : t.campaigns;
  const c = compose(doc, campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
  for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
  return { doc, t, c };
}

import type { WorkspaceAccount } from "../../src/media-plan/checks";
import type { ResolvedAccount } from "../../src/media-plan/compose";
import { templatePlan } from "./fixtures";

export const META = "act_990000000000001", TIKTOK = "7990000000000000001";
export const DEMO_WORKSPACE: WorkspaceAccount[] = [
  { platform: "meta_ads", accountId: META, accountName: "Northpeak Media", currency: "EUR" },
  { platform: "tiktok_ads", accountId: TIKTOK, accountName: "Northpeak0416", currency: "EUR" },
  { platform: "google_ads", accountId: "9900000002", accountName: "GET MCP ADS — SANDBOX EUR", currency: "EUR" },
  { platform: "snapchat_ads", accountId: "e2388280-0000-4000-8000-000000000001", accountName: "GET MCP ADS Sandbox", currency: "EUR" },
];
export const DEMO_ACCOUNTS: ResolvedAccount[] = [{ accountRef: "meta-fr-hlv", platform: "meta_ads", accountId: META, currency: "EUR" }, { accountRef: "tt-fr", platform: "tiktok_ads", accountId: TIKTOK, currency: "EUR" }];
export function demoDocument() {
  const doc = templatePlan();
  doc.frame.name = "Halvane FA27";
  delete doc.frame.budgetTotal; delete doc.frame.reserve;
  doc.lines = doc.lines.filter(l => l.marketId === "FR" && l.brandId === "hlv" && (l.platform === "meta_ads" || l.platform === "tiktok_ads"));
  for (const l of doc.lines) {
    l.budget = { ...l.budget, period: "daily", amount: l.platform === "tiktok_ads" ? 20 : 5, pacing: "even", level: "adset", mode: "daily", basis: "net_media" };
    if (l.destination.url) l.destination.url = `https://www.example.com/?plan=halvane-fa27&line=${l.id}`;
  }
  for (const a of doc.accounts) { if (a.id === "meta-fr-hlv") Object.assign(a, { accountId: META, accountName: "Northpeak Media", status: "resolved" }); if (a.id === "tt-fr") Object.assign(a, { accountId: TIKTOK, accountName: "Northpeak0416", status: "resolved" }); }
  doc.questions = [];
  const hlv = doc.brands.find(b => b.id === "hlv")!;
  hlv.identities = [{ platform: "meta_ads", accountRef: "meta-fr-hlv", pageId: "9900000000000101" }, { platform: "tiktok_ads", accountRef: "tt-fr", identityType: "TT_USER", identityId: "4e7a5f5f-0000-4000-8000-000000000001" }];
  for (const c of doc.creatives) {
    if (c.format === "video") c.files = [
      { role: "main", kind: "video", mimeType: "video/mp4", name: "ISO_META_video_9x16_20261030", native: { platform: "meta_ads", accountId: META, id: "1779063526476413" } },
      { role: "cover", kind: "image", mimeType: "image/jpeg", name: "Cover 9x16", native: { platform: "meta_ads", accountId: META, id: "e8175bb383f204478e746203a02fd72d" } },
      { role: "main", kind: "video", mimeType: "video/mp4", name: "GMA_Hero_916_R3_covers_b7c1.mp4", native: { platform: "tiktok_ads", accountId: TIKTOK, id: "v10033g50000dbicd1vog65g5nos5hm0" } },
      { role: "cover", kind: "image", mimeType: "image/jpeg", name: "GMA_Cover_916_R3_b7c1.jpg", native: { platform: "tiktok_ads", accountId: TIKTOK, id: "ad-site-i18n-sg/20261030c7c73f32ca6adce340f18e37" } },
    ];
    if (c.format === "image") c.files = [{ role: "main", kind: "image", mimeType: "image/jpeg", name: "Image 4x5", native: { platform: "meta_ads", accountId: META, id: "662ef11563090c6e67db77af837c3717" } }];
  }
  return doc;
}

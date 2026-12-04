import { readFileSync } from "node:fs";
import { join } from "node:path";
import { documentSchema, type PlanDocument } from "../../src/media-plan/document";
import type { AccountFacts } from "../../src/media-plan/translate";

export const truth = JSON.parse(readFileSync(join(__dirname, "..", "fixtures", "media-plan-samples", "media-plan-expected.json"), "utf8"));
export const templatePlan = (): PlanDocument => documentSchema.parse(structuredClone(truth.template.document));
export const facts: AccountFacts[] = truth.fixtures.providerFacts.accounts;

export function boundFr() {
  const doc = templatePlan();
  doc.lines = doc.lines.filter(l => l.marketId === "FR");
  const meta = { accountRef: "meta-fr-hlv", platform: "meta_ads", accountId: "act_990000000000001", currency: "EUR" };
  const tiktok = { accountRef: "tt-fr", platform: "tiktok_ads", accountId: "7990000000000000001", currency: "EUR" };
  for (const c of doc.creatives) {
    if (c.format === "image") c.files = [{ role: "main", kind: "image", mimeType: "image/jpeg", native: { platform: "meta_ads", accountId: meta.accountId, id: "662ef11563090c6e67db77af837c3717" } }];
    if (c.format === "video") c.files = [
      { role: "main", kind: "video", mimeType: "video/mp4", native: { platform: "tiktok_ads", accountId: tiktok.accountId, id: "v10033g50000dbi5ngvog65vblcm5oa0" } },
      { role: "cover", kind: "image", mimeType: "image/jpeg", native: { platform: "tiktok_ads", accountId: tiktok.accountId, id: "ad-site-i18n-sg/202610305d0d7b2a0b0a4b6f8e4a0c1d" } },
      { role: "main", kind: "video", mimeType: "video/mp4", native: { platform: "meta_ads", accountId: meta.accountId, id: "1234567890123456" } },
      { role: "cover", kind: "image", mimeType: "image/jpeg", native: { platform: "meta_ads", accountId: meta.accountId, id: "e8175bb383f204478e746203a02fd72d" } },
    ];
  }
  const accounts = [meta, tiktok];
  const providerFacts: AccountFacts[] = [
    { accountRef: "meta-fr-hlv", accountId: meta.accountId, currency: "EUR", timezone: "Europe/Paris", pixelsAccessible: ["300000000000101"] },
    { accountRef: "tt-fr", accountId: tiktok.accountId, currency: "EUR", timezone: "Europe/Paris", pixelsAccessible: ["CTESTHLVFR000000001"] },
  ];
  return { doc, accounts, providerFacts };
}

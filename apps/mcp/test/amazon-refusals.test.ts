import { afterEach, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { nativePayload } from "../src/launcher/engine";
import { launchContract } from "../src/launcher/contract";
import { planSchema } from "../src/launcher/schema";

const config = { accessToken: "access", clientId: "client", allowedAccountIds: ["EU:123"], jobSigningKey: "a".repeat(64), orgId: "org-a" };
const tool = (name: string) => collect("amazon_ads", config).find(t => t.name === `amazon_ads_${name}`)!;
const data = (r: any) => JSON.parse(r.content[0].text);
const accountId = "EU:123", payload = { name: "Test", budget: 5, budgetType: "daily", state: "paused", tactic: "T00020" };
async function confirmed(status: number, body: unknown, headers: Record<string, string> = {}) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([{ code: "SUCCESS", campaignId: 7 }], { status: 207 })));
  const preview = data(await tool("create_sd_campaign").handler({ accountId, payload }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers })));
  return tool("create_sd_campaign").handler({ accountId, payload, confirm: true, previewToken: preview.previewToken }) as Promise<any>;
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("returns Amazon's own reason for a refused write as a conclusive refusal", async () => {
  const r = await confirmed(400, { code: "INVALID_ARGUMENT", details: "Sponsored Display is not available for this profile." });
  expect(r.isError).toBe(true);
  expect(data(r)).toMatchObject({ applied: false, outcome: "rejected", httpStatus: 400 });
  expect(data(r).error).toContain("Sponsored Display is not available for this profile.");
  expect(() => nativePayload(r)).toThrow("Sponsored Display is not available");
});

it("turns an Amazon 429 into a wait, nothing applied", async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-18T19:30:00.000Z"));
  const r = await confirmed(429, { code: "THROTTLED" }, { "retry-after": "20" });
  expect(r._meta).toEqual({ providerNotApplied: "rate_limited", providerRetryAt: "2026-11-18T19:30:20.000Z" });
  expect(() => nativePayload(r)).toThrow("Saved progress will resume after 2026-11-18T19:30:20.000Z");
});

it("keeps a server error uncertain", async () => {
  await expect(confirmed(500, { code: "INTERNAL_ERROR" })).rejects.toThrow("HTTP 500");
});

it("reads an Amazon daily budgetType as a daily budget in the contract", () => {
  const plan = planSchema.parse({ title: "Amazon", brief: "Display.", targets: [{ id: "amazon", platform: "amazon_ads", accountId, currency: "EUR", formats: ["image"], steps: [
    { id: "c0", label: "Campaign", tool: "amazon_ads_create_sd_campaign", arguments: { payload } },
  ] }] });
  expect(launchContract(plan).budgets).toEqual([expect.objectContaining({ amount: 5, period: "day" })]);
});

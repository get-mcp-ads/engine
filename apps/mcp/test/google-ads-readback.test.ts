import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { nativePayload } from "../src/launcher/engine";
import { readbackTargets } from "../src/google-ads-writes";

const cid = "9900000002", root = `customers/${cid}/`, campaign = root + "campaigns/123", budget = root + "campaignBudgets/77";
const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
const tool = () => collect("google_ads", config).find((t) => t.name === "google_ads_apply_plan")!;
const data = (r: any) => JSON.parse(r.content[0].text);
const status = (value: string) => ({ kind: "campaignOperation", update: { resourceName: campaign, status: value }, updateMask: "status" });
const amount = (micros: string) => ({ kind: "campaignBudgetOperation", update: { resourceName: budget, amountMicros: micros }, updateMask: "amountMicros" });
let mutates: number, queries: string[];
function google(options: { mutate?: () => Response | Promise<Response>; read?: (query: string) => Response | Promise<Response> }) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("oauth2")) return Response.json({ access_token: "x" });
    if (url.endsWith("search")) {
      const query = String(JSON.parse(String(init?.body)).query);
      if (query.includes("FROM customer")) return Response.json({ results: [{ customer: { id: cid, currencyCode: "EUR", testAccount: true } }] });
      queries.push(query);
      return options.read?.(query) ?? Response.json({ results: [] });
    }
    mutates++;
    return options.mutate?.() ?? Response.json({});
  }));
}
const serverError = () => new Response("<html>Internal error</html>", { status: 500 });
async function confirmed(operations: unknown[]) {
  const args = { customerId: cid, currency: "EUR", operations };
  const plan = data(await tool().handler(args));
  return tool().handler({ ...args, confirm: true, expectedPlanHash: plan.planHash }) as Promise<any>;
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("Google read-back after an ambiguous mutate reply", () => {
  it("reports not_applied with the platform error when the previous status is still in place, without sending the write again", async () => {
    mutates = 0; queries = [];
    google({ mutate: serverError, read: () => Response.json({ results: [{ campaign: { resourceName: campaign, status: "PAUSED" } }] }) });
    const result = await confirmed([status("ENABLED")]);
    expect(result.isError).toBe(true);
    const receipt = data(result);
    expect(receipt).toMatchObject({ applied: false, outcome: "not_applied", retrySafe: true, verification: { mode: "readback_after_error", notApplied: true, entities: [{ resourceName: campaign, status: "PAUSED" }] } });
    expect(receipt.error).toBeTruthy();
    expect(mutates).toBe(1);
    expect(queries).toEqual([`SELECT campaign.resource_name, campaign.status FROM campaign WHERE campaign.resource_name IN ('${campaign}')`]);
    expect(() => nativePayload(result)).toThrow();
  });

  it("reports applied when every requested value is in place", async () => {
    mutates = 0; queries = [];
    google({ mutate: serverError, read: (q) => Response.json({ results: q.includes("FROM campaign_budget") ? [{ campaignBudget: { resourceName: budget, amountMicros: "25000000" } }] : [{ campaign: { resourceName: campaign, status: "ENABLED" } }] }) });
    const result = await confirmed([status("ENABLED"), amount("25000000")]);
    expect(result.isError).toBeFalsy();
    expect(data(result)).toMatchObject({ applied: true, verification: { confirmed: true, mode: "readback_after_error" }, result: { mutateOperationResponses: [{ campaignResult: { resourceName: campaign } }, { campaignBudgetResult: { resourceName: budget } }] } });
    expect(mutates).toBe(1);
  });

  it.each([
    ["the read fails", () => serverError()],
    ["the entity is missing", () => Response.json({ results: [] })],
  ])("keeps the outcome uncertain when %s", async (_name, read) => {
    mutates = 0; queries = [];
    google({ mutate: serverError, read });
    await expect(confirmed([status("ENABLED")])).rejects.toThrow();
    expect(mutates).toBe(1);
  });

  it("keeps a mixed read uncertain: an atomic mutate applies all of it or none", async () => {
    mutates = 0; queries = [];
    google({ mutate: serverError, read: (q) => Response.json({ results: q.includes("FROM campaign_budget") ? [{ campaignBudget: { resourceName: budget, amountMicros: "10000000" } }] : [{ campaign: { resourceName: campaign, status: "ENABLED" } }] }) });
    await expect(confirmed([status("ENABLED"), amount("25000000")])).rejects.toThrow();
  });

  it("does not read back creations, removals, cleared fields or other fields", async () => {
    expect(readbackTargets([{ campaignOperation: { create: { name: "x" } } }])).toBeUndefined();
    expect(readbackTargets([{ campaignOperation: { remove: campaign } }])).toBeUndefined();
    expect(readbackTargets([{ campaignOperation: { update: { resourceName: campaign }, updateMask: "end_date_time" } }])).toBeUndefined();
    expect(readbackTargets([{ campaignOperation: { update: { resourceName: campaign, targetCpa: {} }, updateMask: "target_cpa" } }])).toBeUndefined();
    expect(readbackTargets([{ adGroupCriterionOperation: { update: { resourceName: root + "adGroupCriteria/1~2", status: "PAUSED" }, updateMask: "status" } }])).toBeUndefined();
    expect(readbackTargets([{ campaignOperation: { update: { resourceName: campaign, startDateTime: "2026-12-01 00:00:00", name: "Renamed" }, updateMask: "start_date_time,name" } }]))
      .toEqual([{ kind: "campaignOperation", resourceName: campaign, json: "campaign", table: "campaign", expected: { start_date_time: { path: "startDateTime", value: "2026-12-01 00:00:00" }, name: { path: "name", value: "Renamed" } } }]);
    mutates = 0; queries = [];
    google({ mutate: () => Response.json({ error: { details: [{ errors: [{ errorCode: { campaignError: "X" }, message: "bad" }] }] } }, { status: 400 }) });
    const refused = data(await confirmed([status("ENABLED")]));
    expect(refused).toMatchObject({ applied: false, outcome: "rejected" });
    expect(queries).toEqual([]);
  });
});

import { afterEach, it, expect, vi } from "vitest";
import { collect, allTools, writeToolNames } from "../src/registry";
import { SnapClient } from "../src/sources/snapchat_ads/client";
import {
  snapMidnight,
  snapReportRows,
} from "../src/sources/snapchat_ads/report";
import { normalizeMetricRow, aggregateMetrics } from "../src/creative-metrics";
const account = "e2388280-0000-4000-8000-000000000001",
  campaign = "7a544b38-3037-42ec-8514-464610058e8c";
const tools = collect("snapchat_ads", { accessToken: "TEST_TOKEN" });
async function call(name: string, args: any = {}) {
  const r = (await tools
    .find((t) => t.name === name)!
    .handler({ adAccountId: account, ...args })) as any;
  return { error: r.isError, data: JSON.parse(r.content[0].text) };
}
const response = (data: any, status = 200) =>
  new Response(JSON.stringify(data), { status });
afterEach(() => vi.unstubAllGlobals());
it("Snap previews do not call the provider and creation is paused", async () => {
  const f = vi.fn();
  vi.stubGlobal("fetch", f);
  const r = await call("snapchat_create_campaign", {
    spec: { name: "QA", start_time: "2026-09-12T00:00:00Z" },
  });
  expect(r.data.preview).toBe(true);
  expect(r.data.payload.campaigns[0].status).toBe("PAUSED");
  expect(f).not.toHaveBeenCalled();
});
it("Snap rejects account overrides, bad monetary values and embedded secrets", async () => {
  expect(
    (
      await call("snapchat_create_campaign", {
        spec: {
          name: "QA",
          start_time: "2026-09-12T00:00:00Z",
          ad_account_id: "other",
        },
      })
    ).error,
  ).toBe(true);
  expect(
    (
      await call("snapchat_update_campaign", {
        entityId: campaign,
        spec: { daily_budget_micro: 1.5 },
      })
    ).error,
  ).toBe(true);
  expect(
    (
      await call("snapchat_update_adsquad", {
        entityId: campaign,
        spec: { targeting: { access_token: "bad" } },
      })
    ).error,
  ).toBe(true);
});
it("Snap blocks cross-account writes", async () => {
  const f = vi
    .fn()
    .mockResolvedValue(
      response({
        campaigns: [{ campaign: { id: campaign, ad_account_id: "other" } }],
      }),
    );
  vi.stubGlobal("fetch", f);
  expect(
    (
      await call("snapchat_update_campaign", {
        entityId: campaign,
        spec: { name: "QA" },
        confirm: true,
      })
    ).error,
  ).toBe(true);
  expect(f).toHaveBeenCalledTimes(1);
});
it("Snap PATCH only edits requested fields", async () => {
  const f = vi
    .fn()
    .mockResolvedValueOnce(
      response({
        campaigns: [
          {
            campaign: {
              id: campaign,
              ad_account_id: account,
              name: "Old",
              status: "PAUSED",
            },
          },
        ],
      }),
    )
    .mockResolvedValueOnce(response({ request_status: "SUCCESS" }));
  vi.stubGlobal("fetch", f);
  expect(
    (
      await call("snapchat_update_campaign", {
        entityId: campaign,
        spec: { name: "New" },
        confirm: true,
      })
    ).error,
  ).toBeUndefined();
  const [url, init] = f.mock.calls[1];
  expect(url).toContain(`/adaccounts/${account}/campaigns/${campaign}`);
  expect(init.method).toBe("PATCH");
  expect(JSON.parse(init.body)).toEqual([
    { op: "replace", path: "/name", value: "New" },
  ]);
});
it("Snap reports per-item HTTP 200 errors without retrying writes", async () => {
  const f = vi
    .fn()
    .mockResolvedValue(
      response({
        request_status: "SUCCESS",
        campaigns: [
          {
            sub_request_status: "ERROR",
            sub_request_error_reason: "Invalid budget",
          },
        ],
      }),
    );
  vi.stubGlobal("fetch", f);
  await expect(
    new SnapClient({ accessToken: "x" }).request("/campaigns", "POST", {}),
  ).rejects.toThrow("Invalid budget");
  expect(f).toHaveBeenCalledTimes(1);
});
it("Snap persists refresh tokens before retry", async () => {
  const saved = vi.fn();
  const f = vi
    .fn()
    .mockResolvedValueOnce(response({}, 401))
    .mockResolvedValueOnce(
      response({
        access_token: "new",
        refresh_token: "new-refresh",
        expires_in: 3600,
      }),
    )
    .mockResolvedValueOnce(response({ request_status: "SUCCESS" }));
  vi.stubGlobal("fetch", f);
  await new SnapClient({
    accessToken: "old",
    refreshToken: "refresh",
    clientId: "id",
    clientSecret: "secret",
    onTokenRefresh: saved,
  }).request("/adaccounts/" + account);
  expect(saved).toHaveBeenCalledWith({
    accessToken: "new",
    refreshToken: "new-refresh",
    expiresIn: 3600,
  });
  expect(f.mock.calls[2][1].headers.Authorization).toBe("Bearer new");
});
it("Snap uses native demographic dimension and pivot", async () => {
  const f = vi.fn().mockResolvedValue(response({ request_status: "SUCCESS" }));
  vi.stubGlobal("fetch", f);
  await call("snapchat_get_insights", {
    breakdown: "ad",
    reportDimension: "age",
    startTime: "2026-09-01T00:00:00Z",
    endTime: "2026-09-02T00:00:00Z",
  });
  const url = new URL(f.mock.calls[0][0]);
  expect(url.searchParams.get("report_dimension")).toBe("age");
  expect(url.searchParams.has("dimension")).toBe(false);
});
it("Snap normalizes micro currency and missing data", () => {
  expect(
    aggregateMetrics(
      [
        normalizeMetricRow(
          {
            spend: 2500000,
            impressions: 1000,
            swipes: 10,
            conversion_purchases: 2,
            conversion_purchases_value: 20000000,
          },
          ["spend", "ctr", "cpa", "roas"],
          "snapchat_ads",
        ),
      ],
      ["spend", "ctr", "cpa", "roas"],
      "snapchat_ads",
    ),
  ).toMatchObject({ spend: 2.5, ctr: 1, cpa: 1.25, roas: 8 });
  expect(normalizeMetricRow({}, ["spend"], "snapchat_ads").spend).toBeNull();
});
it("Snap reporting respects DST and row identity", () => {
  expect(snapMidnight("2026-03-29", "Europe/Paris")).toBe(
    "2026-03-28T23:00:00.000Z",
  );
  expect(snapMidnight("2026-03-30", "Europe/Paris")).toBe(
    "2026-03-29T22:00:00.000Z",
  );
  expect(
    snapReportRows({
      total_stats: [
        {
          total_stat: {
            breakdown_stats: { ad: [{ id: "ad1", stats: { spend: 1 } }] },
          },
        },
      ],
    }),
  ).toEqual([{ ad_id: "ad1", spend: 1 }]);
});
it("Snap write discovery drives enforcement", () => {
  const w = writeToolNames("snapchat_ads");
  expect(w).toHaveLength(32);
  expect(w).toContain("snapchat_upload_media");
  for (const t of allTools().filter((t) => t.platform === "snapchat_ads"))
    expect(t.write).toBe(w.includes(t.name));
});

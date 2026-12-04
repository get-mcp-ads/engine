import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { collect } from "../src/registry";
import { reportChunks } from "../src/sources/pinterest_ads/platforms/pinterest/report-merge";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json" },
});

async function run(input: Record<string, unknown>) {
  const tool = collect("pinterest_ads", { accessToken: "test-token" }).find(t => t.name === "pinterest_run_report")!;
  const result = await tool.handler(z.object(tool.shape).parse({ adAccountId: "549000000003", ...input }));
  return { isError: result.isError, payload: JSON.parse(result.content[0].text) };
}

function stubReports(rowsForJob: (body: Record<string, unknown>) => unknown) {
  const bodies: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.method === "POST") {
      bodies.push(JSON.parse(String(init.body)));
      return json({ token: `job-${bodies.length}`, report_status: "IN_PROGRESS" });
    }
    if (url.pathname.endsWith("/reports")) {
      const token = url.searchParams.get("token");
      return json({ report_status: "FINISHED", url: `https://reports.example.test/${token}.json` });
    }
    if (url.hostname === "reports.example.test") {
      const index = Number(url.pathname.match(/job-(\d+)/)![1]) - 1;
      return json(rowsForJob(bodies[index]));
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { bodies, fetchMock };
}

const days = (start: string, end: string) => (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-15T18:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Pinterest reports longer than one reporting job", () => {
  it("runs January 1 to November 15 as consecutive jobs and recomputes ROAS from summed values", async () => {
    const { bodies } = stubReports((body) => {
      const first = body.start_date === "2026-01-01";
      return {
        "111": [{ CAMPAIGN_ID: 111, CAMPAIGN_NAME: "SH | PROFIT | KEYWORDS | CHECKOUT", SPEND_IN_DOLLAR: first ? 10_000 : 20_000, SPEND_IN_MICRO_DOLLAR: first ? 10_000e6 : 20_000e6, TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR: first ? 100_000e6 : 40_000e6, CHECKOUT_ROAS: first ? 10 : 2, DATE: body.start_date }],
        "222": [{ CAMPAIGN_ID: 222, CAMPAIGN_NAME: "Prospecting", SPEND_IN_DOLLAR: 5_000, SPEND_IN_MICRO_DOLLAR: 5_000e6, TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR: 5_000e6, CHECKOUT_ROAS: 1, DATE: body.start_date }],
      };
    });

    const { isError, payload } = await run({
      level: "CAMPAIGN", granularity: "TOTAL", startDate: "2026-01-01", endDate: "2026-11-15",
      columns: ["CAMPAIGN_NAME", "SPEND_IN_DOLLAR", "TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR", "CHECKOUT_ROAS"],
      clickWindowDays: 60, engagementWindowDays: 60, viewWindowDays: 1, conversionReportTime: "TIME_OF_CONVERSION",
    });

    expect(isError).toBeFalsy();
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(days(String(body.start_date), String(body.end_date))).toBeLessThanOrEqual(185);
      expect(body).toMatchObject({ click_window_days: 60, engagement_window_days: 60, view_window_days: 1, conversion_report_time: "TIME_OF_CONVERSION" });
      expect(body.columns).toContain("SPEND_IN_MICRO_DOLLAR");
    }
    expect(bodies[0].start_date).toBe("2026-01-01");
    expect(bodies[1].end_date).toBe("2026-11-15");
    expect(days(String(bodies[0].end_date), String(bodies[1].start_date))).toBe(2);

    const keyword = payload.rows.find((row: Record<string, unknown>) => row.CAMPAIGN_ID === 111);
    expect(keyword.SPEND_IN_DOLLAR).toBe(30_000);
    expect(keyword.TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR).toBe(140_000e6);
    expect(keyword.CHECKOUT_ROAS).toBeCloseTo(140_000 / 30_000, 10);
    expect(keyword.DATE).toBe("2026-01-01");
    expect(keyword).not.toHaveProperty("SPEND_IN_MICRO_DOLLAR");
    expect(payload.rows).toHaveLength(2);

    expect(payload.totals.values.SPEND_IN_DOLLAR).toBe(40_000);
    expect(payload.totals.values.CHECKOUT_ROAS).toBeCloseTo(150_000 / 40_000, 10);
    expect(payload.jobs).toHaveLength(2);
    expect(payload.warnings.join(" ")).toContain("2 consecutive jobs");
  });

  it("ends MONTH jobs on a month end and WEEK jobs on a Sunday, so no bucket is split", () => {
    for (const chunk of reportChunks("2026-01-01", "2026-11-15", "MONTH").slice(0, -1)) {
      const next = new Date(Date.parse(`${chunk.endDate}T00:00:00Z`) + 86_400_000);
      expect(next.getUTCDate()).toBe(1);
      expect(days(chunk.startDate, chunk.endDate)).toBeLessThanOrEqual(185);
    }
    for (const chunk of reportChunks("2026-01-01", "2026-11-15", "WEEK").slice(0, -1)) {
      expect(new Date(`${chunk.endDate}T00:00:00Z`).getUTCDay()).toBe(0);
      expect(days(chunk.startDate, chunk.endDate)).toBeLessThanOrEqual(185);
    }
    expect(reportChunks("2026-06-01", "2026-11-14", "DAY")).toEqual([{ startDate: "2026-06-01", endDate: "2026-11-14" }]);
  });

  it("refuses a resumable job longer than one reporting job before any network call", async () => {
    const { fetchMock } = stubReports(() => []);
    const { isError, payload } = await run({ startDate: "2026-01-01", endDate: "2026-11-15", waitForReport: false });
    expect(isError).toBe(true);
    expect(payload.platformStatus).toBe("report_range_too_long");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("totals daily rows by summing values, not by averaging daily ROAS, beyond the row limit", async () => {
    stubReports(() => [
      { ADVERTISER_ID: 1, DATE: "2026-10-01", SPEND_IN_DOLLAR: 100, TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR: 900e6, CHECKOUT_ROAS: 9 },
      { ADVERTISER_ID: 1, DATE: "2026-10-02", SPEND_IN_DOLLAR: 300, TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR: 300e6, CHECKOUT_ROAS: 1 },
      { ADVERTISER_ID: 1, DATE: "2026-10-03", SPEND_IN_DOLLAR: 100 },
    ]);
    const { payload } = await run({
      level: "AD_ACCOUNT", granularity: "DAY", startDate: "2026-01-01", endDate: "2026-03-31", limit: 1,
      columns: ["SPEND_IN_DOLLAR", "TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR", "CHECKOUT_ROAS"],
    });
    expect(payload.returnedRows).toBe(1);
    expect(payload.totals.values.SPEND_IN_DOLLAR).toBe(500);
    expect(payload.totals.values.CHECKOUT_ROAS).toBeCloseTo(1_200 / 500, 10);
    expect(payload.totals.rowsAggregated).toBe(3);
    expect(payload.warnings.join(" ")).toContain("do not add up the returned rows");
  });
});

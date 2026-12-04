import { describe, expect, it } from "vitest";
import { reportSchema } from "@get-mcp-ads/data";
import {
  fieldsNamed,
  sanitizeProviderMessage,
  sourceReportError,
} from "../src/data-provider-errors";
import { extractSourceReport } from "../src/data-reports";

const google = reportSchema.parse({
  source: "google_ads",
  account_ids: ["1234567890"],
  date_range: { start: "2026-09-01", end: "2026-09-01" },
  dimensions: ["date", "campaign_id"],
  metrics: ["spend", "videoQuartileP25Rate"],
});
const text = (value: unknown) => [{ type: "text", text: JSON.stringify(value) }];

describe("Provider messages returned by the Data API", () => {
  it("strips credentials, signed URLs, emails and caps the length", () => {
    const out = sanitizeProviderMessage(
      "Denied for jane.doe@example.com: Authorization: Bearer ya29.a0AfB_byC-secretToken " +
        "access_token=EAAGm0PX4ZCpsBAKZB1234567890abcdef see https://user:pw@graph.facebook.com/v21.0/act_1/insights?access_token=abc&sig=1 " +
        "key gma_live_" + "x".repeat(43) + " opaque 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddcc",
    )!;
    expect(out).not.toMatch(/jane|ya29|EAAG|pw@|access_token=abc|gma_live_x|9f8e7d6c5b4a/);
    expect(out).toContain("[email]");
    expect(out).toContain("https://graph.facebook.com/v21.0/act_1/insights?[redacted]");
    expect(sanitizeProviderMessage("x".repeat(1000))!.length).toBeLessThanOrEqual(300);
    expect(sanitizeProviderMessage("metrics.video_quartile_p25_rate act_1234567890")).toBe(
      "metrics.video_quartile_p25_rate act_1234567890",
    );
    expect(sanitizeProviderMessage(undefined)).toBeUndefined();
  });
  it("names the requested fields the provider mentions, by catalog key", () => {
    expect(
      fieldsNamed(google, "Unrecognized field in the query: 'metrics.video_quartile_p25_rate'."),
    ).toEqual(["videoQuartileP25Rate"]);
    expect(fieldsNamed(google, "metrics.cost_micros cannot be selected")).toEqual(["spend"]);
    expect(fieldsNamed(google, "Nothing relevant")).toEqual([]);
    expect(fieldsNamed(google, "Check the date range and spend limits")).toEqual([]);
    expect(fieldsNamed(google, "segments.date is incompatible")).toEqual(["date"]);
  });
});

describe("Provider failure classification", () => {
  it("fails a Google Ads 400 for an unrecognized field at once, with its reason", () => {
    const e = sourceReportError(
      google,
      {
        error: "Unrecognized field in the query: 'metrics.video_quartile_p25_rate'.",
        platform: "google-ads",
        code: 400,
        status: "INVALID_ARGUMENT",
      },
      [],
    );
    expect(e).toMatchObject({ code: "SOURCE_REPORT_FAILED", status: 422 });
    expect(e.details).toEqual({
      provider_message: "Unrecognized field in the query: 'metrics.video_quartile_p25_rate'.",
      fields: ["videoQuartileP25Rate"],
    });
  });
  it("fails permission and auth errors at once", () => {
    expect(
      sourceReportError(google, { error: "User doesn't have permission", isPermission: true }, []).status,
    ).toBe(422);
    expect(sourceReportError(google, { error: "Token expired", code: 401, isAuth: true }, []).status).toBe(422);
    expect(
      sourceReportError(
        google,
        { error: { code: "ACCOUNT_NOT_ALLOWED", recoverable: false } },
        [{ type: "text", text: "This account is not selected." }, ...text({ error: { code: "ACCOUNT_NOT_ALLOWED", recoverable: false } })],
      ),
    ).toMatchObject({ status: 422, details: { provider_message: "This account is not selected." } });
  });
  it("keeps retries for 5xx, timeouts and unknown errors", () => {
    expect(sourceReportError(google, { error: "Internal error", code: 500 }, []).status).toBe(502);
    expect(
      sourceReportError(google, { error: "Google Ads API request timed out after 30 seconds", code: 408, status: "TIMEOUT" }, []).status,
    ).toBe(502);
    expect(
      sourceReportError(
        google,
        { error: { code: "PLATFORM_ERROR", recoverable: true } },
        [{ type: "text", text: "google_ads_get_insights failed: socket hang up" }],
      ).status,
    ).toBe(502);
    expect(sourceReportError(google, {}, []).status).toBe(502);
  });
  it("classifies thrown provider errors by their text when no status is given", () => {
    expect(
      sourceReportError(
        google,
        { error: { code: "PLATFORM_ERROR", recoverable: true } },
        [{ type: "text", text: "meta_get_insights failed: (#100) Invalid parameter: breakdowns" }],
      ).status,
    ).toBe(422);
    expect(sourceReportError(google, { error: "Snap API 400: {\"message\":\"bad\"}" }, []).status).toBe(422);
  });
  it("keeps rate limits on their own retry path", () => {
    expect(
      sourceReportError(google, { error: { code: "RATE_LIMITED", recoverable: true } }, [], 42),
    ).toMatchObject({ code: "SOURCE_RATE_LIMITED", status: 429, retryAfter: 42 });
    expect(
      sourceReportError(google, { error: "Too many", code: 429, isRateLimit: true }, [], 60).code,
    ).toBe("SOURCE_RATE_LIMITED");
    expect(
      sourceReportError(google, { error: "Quota", status: "RESOURCE_EXHAUSTED" }, []).code,
    ).toBe("SOURCE_RATE_LIMITED");
  });
  it("classifies an error body returned as a report", async () => {
    await expect(
      extractSourceReport(
        async () => ({ error: "Invalid metric videoQuartileP25Rate for resource customer", data: null }),
        google,
        "1234567890",
        "2026-09-01",
      ),
    ).rejects.toMatchObject({
      status: 422,
      details: { fields: ["videoQuartileP25Rate"] },
    });
  });
});

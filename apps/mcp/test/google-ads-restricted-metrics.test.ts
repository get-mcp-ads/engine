import { describe, expect, it } from "vitest";
import { formatMcpToolError } from "../src/sources/google_ads/core/errors";
import { GoogleAdsApiException } from "../src/sources/google_ads/platforms/google-ads/types";

const refused = () => new GoogleAdsApiException(
  "The developer doesn't have access to metrics: 'auction_insight_search_impression_share'.", 403, "UNKNOWN", "req_1",
  [{ errorCode: { authorizationError: "METRIC_ACCESS_DENIED" }, message: "The developer doesn't have access to metrics: 'auction_insight_search_impression_share'." }],
);

describe("a metric Google keeps to allowlisted developers", () => {
  it("is not an authentication error, and says what to use instead", () => {
    const error = refused();
    expect(error.isRestrictedMetricError).toBe(true);
    expect(error.isAuthError).toBe(false);
    expect(error.suggestion).not.toMatch(/Re-authenticate/);
    expect(error.suggestion).toMatch(/not publicly available/);
    expect(error.suggestion).toMatch(/search_impression_share/);
  });

  it("reaches the assistant without isAuth", () => {
    const body = JSON.parse(formatMcpToolError(refused()).content[0].text);
    expect(body).toMatchObject({ code: 403, isAuth: false });
    expect(body.suggestion).toMatch(/reconnecting changes nothing/);
  });

  it("leaves every other 403 an authentication error", () => {
    const other = new GoogleAdsApiException("denied", 403, "PERMISSION_DENIED", "req_2", [{ errorCode: { authorizationError: "USER_PERMISSION_DENIED" } }]);
    expect(other.isAuthError).toBe(true);
    expect(other.suggestion).toBe("Re-authenticate with Google Ads");
    expect(JSON.parse(formatMcpToolError(other).content[0].text).isAuth).toBe(true);
  });
});

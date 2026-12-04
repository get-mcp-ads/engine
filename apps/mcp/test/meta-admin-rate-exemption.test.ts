import {describe, expect, it, vi} from "vitest";
import {hasMetaReadRateExemption, reserveRate} from "../src/rate-limit";
import type {Sql} from "../src/db";

const owner = {orgId: "org-owner", clerkUserId: "user-owner", dev: false};
const configured = JSON.stringify([{orgId: owner.orgId, clerkUserId: owner.clerkUserId}]);
describe("explicit Meta administrator read-rate exemption", () => {
  it("matches both authenticated identity and organization for Meta reads only", () => {
    expect(hasMetaReadRateExemption(configured, owner, "meta_ads", true)).toBe(true);
    expect(hasMetaReadRateExemption(configured, {...owner, clerkUserId: "colleague"}, "meta_ads", true)).toBe(false);
    expect(hasMetaReadRateExemption(configured, {...owner, orgId: "another-org"}, "meta_ads", true)).toBe(false);
    expect(hasMetaReadRateExemption(configured, owner, "meta_ads", false)).toBe(false);
    expect(hasMetaReadRateExemption(configured, owner, "google_ads", true)).toBe(false);
    expect(hasMetaReadRateExemption(configured, {...owner, dev: true}, "meta_ads", true)).toBe(false);
  });
  it.each([undefined, "", "{", "null", "{}", "[null]", '[{"orgId":"*","clerkUserId":"*"}]'])("fails closed for %s", value => {
    expect(hasMetaReadRateExemption(value, owner, "meta_ads", true)).toBe(false);
  });
  it("never refuses a Meta read, exempt or not: Get MCP Ads no longer caps customers' calls", async () => {
    const sql = vi.fn(async () => []) as unknown as Sql;
    for (const tenantExempt of [true, false]) {
      expect(await reserveRate(sql, "meta_ads", owner.orgId, "meta_get_insights", {adAccountId: "act_123"}, "adAccountId", new Date(), {tenantExempt})).toEqual({ok: true});
    }
    expect(await reserveRate(sql, "tiktok_ads", owner.orgId, "tiktok_get_campaigns", {advertiserId: "123"}, "advertiserId")).toEqual({ok: true});
  });
});

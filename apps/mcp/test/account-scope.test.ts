import { describe, expect, it } from "vitest";
import type { ConnectionRecord } from "../src/credentials";
import { accountCheck, nestedAccountIds } from "../src/gateway";

const TIKTOK: ConnectionRecord = { platform: "tiktok_ads", account_ids: ["7000000000000000001"] } as ConnectionRecord;
const GOOGLE: ConnectionRecord = { platform: "google_ads", account_ids: ["123-456-7890"] } as ConnectionRecord;

describe("account scope", () => {
  it("keeps Adjust application tokens exact across the gateway account check", () => {
    const connection = { platform: "adjust", account_ids: ["opaque-app"] } as ConnectionRecord;
    expect(accountCheck("adjust", connection, { appToken: "opaque-app" })).toBeNull();
    expect(accountCheck("adjust", connection, { appToken: "opaqueapp" })).toMatch(/not among/);
    expect(accountCheck("adjust", connection, { appToken: "foreign-app" })).toMatch(/not among/);
  });
  it("lets the selected account through", () => {
    expect(accountCheck("tiktok_ads", TIKTOK, { advertiserId: "7000000000000000001" })).toBeNull();
  });

  it("rejects an unselected account", () => {
    const refusal = accountCheck("tiktok_ads", TIKTOK, { advertiserId: "7000000000000000002" });
    expect(refusal).toMatch(/not among/);
  });

  it("rejects an ID hidden in a generic escape hatch", () => {
    const refusal = accountCheck("tiktok_ads", TIKTOK, {
      endpoint: "campaign/get",
      parameters: { advertiser_id: "7000000000000000002", fields: ["campaign_id"] },
    });
    expect(refusal).toMatch(/7000000000000000002/);
  });

  it("lets the same escape hatch through on the selected account", () => {
    expect(
      accountCheck("tiktok_ads", TIKTOK, {
        endpoint: "campaign/get",
        parameters: { advertiser_id: "7000000000000000001" },
      }),
    ).toBeNull();
  });

  it("lets an escape hatch with no account at all through", () => {
    expect(accountCheck("tiktok_ads", TIKTOK, { endpoint: "tool/region", parameters: {} })).toBeNull();
  });

  it("normalizes dashes in Google Ads IDs", () => {
    expect(accountCheck("google_ads", GOOGLE, { customerId: "1234567890" })).toBeNull();
    expect(accountCheck("google_ads", GOOGLE, { customerId: "999-999-9999" })).toMatch(/not among/);
  });

  it("checks every ID in a list", () => {
    const refusal = accountCheck("tiktok_ads", TIKTOK, {
      parameters: { advertiser_ids: ["7000000000000000001", "7000000000000000002"] },
    });
    expect(refusal).toMatch(/7000000000000000002/);
  });

  it("rejects everything while no account is selected", () => {
    const empty = { platform: "tiktok_ads", account_ids: [] } as unknown as ConnectionRecord;
    expect(accountCheck("tiktok_ads", empty, {})).toMatch(/No tiktok_ads account has been selected/);
  });
});

describe("account ID detection", () => {
  it("finds account keys whatever the case or depth", () => {
    expect(nestedAccountIds({ advertiser_id: "1" })).toEqual(["1"]);
    expect(nestedAccountIds({ advertiserId: "1" })).toEqual(["1"]);
    expect(nestedAccountIds({ a: { b: { customer_id: "2" } } })).toEqual(["2"]);
    expect(nestedAccountIds({ ad_account_id: "3" })).toEqual(["3"]);
    expect(nestedAccountIds({ ACCOUNT_ID: "4" })).toEqual(["4"]);
    expect(nestedAccountIds({ advertiser_id: "1,2" })).toEqual(["1", "2"]);
  });

  it("does not mistake a neighboring key for an account", () => {
    expect(nestedAccountIds({ campaign_ids: ["1"] })).toEqual([]);
    expect(nestedAccountIds({ business_id: "1" })).toEqual([]);
    expect(nestedAccountIds({ loginCustomerId: "1" })).toEqual([]);
    expect(nestedAccountIds({ fields: ["advertiser_id"] })).toEqual([]);
  });

  it("does not loop forever on a deep structure", () => {
    let deep: unknown = { advertiser_id: "1" };
    for (let i = 0; i < 20; i += 1) deep = { nested: deep };
    expect(() => nestedAccountIds(deep)).not.toThrow();
  });
});

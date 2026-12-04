import { describe, expect, it } from "vitest";
import { managerFor, type ConnectionRecord } from "../src/credentials";

function connection(available: unknown): ConnectionRecord {
  return {
    platform: "google_ads",
    account_ids: [],
    encrypted_access_token: null,
    encrypted_refresh_token: null,
    metadata: { available },
  };
}

const HIERARCHY = [
  { id: "9900000004", manager: true },
  { id: "9900000003", parentId: "9900000004" },
  { id: "4709368658", parentId: "9900000004" },
  { id: "9900000007", manager: true },
];

describe("managerFor", () => {
  it("uses a verified root for a nested customer instead of requiring a direct parent", () => {
    expect(managerFor(connection([
      { id: "100", manager: true },
      { id: "200", manager: true, parentId: "100" },
      { id: "300", parentId: "200", loginCustomerId: "customers/100" },
      { id: "400", loginCustomerId: "100" },
    ]), "300")).toBe("100");
    expect(managerFor(connection([{ id: "100", manager: true }, { id: "400", loginCustomerId: "100" }]), "400")).toBe("100");
  });

  it("rejects a root missing from this authorization or not marked as a manager", () => {
    expect(managerFor(connection([{ id: "300", loginCustomerId: "100" }]), "300")).toBeUndefined();
    expect(managerFor(connection([{ id: "100" }, { id: "300", loginCustomerId: "100" }]), "300")).toBeUndefined();
  });

  it("announces the MCC of a managed account", () => {
    expect(managerFor(connection(HIERARCHY), "9900000003")).toBe("9900000004");
  });

  it("announces nothing for a directly accessible account", () => {
    expect(managerFor(connection(HIERARCHY), "9900000007")).toBeUndefined();
  });

  it("accepts the ID in its display forms", () => {
    expect(managerFor(connection(HIERARCHY), "990-000-0003")).toBe("9900000004");
    expect(managerFor(connection(HIERARCHY), "customers/9900000003")).toBe("9900000004");
  });

  it("rejects a parent not declared as a manager", () => {
    const suspect = [{ id: "111", parentId: "222" }, { id: "222" }];
    expect(managerFor(connection(suspect), "111")).toBeUndefined();
  });

  it("returns nothing when the connection carries no hierarchy", () => {
    expect(managerFor(connection(undefined), "9900000003")).toBeUndefined();
    expect(managerFor(connection([]), "9900000003")).toBeUndefined();
  });

  it("returns nothing without a target account", () => {
    expect(managerFor(connection(HIERARCHY), undefined)).toBeUndefined();
    expect(managerFor(connection(HIERARCHY), "")).toBeUndefined();
    expect(managerFor(connection(HIERARCHY), 42)).toBeUndefined();
  });

  it("returns nothing for an account unknown to the connection", () => {
    expect(managerFor(connection(HIERARCHY), "9999999999")).toBeUndefined();
  });
});

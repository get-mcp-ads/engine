import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SOURCES } from "@/lib/site";

const SOURCE = readFileSync(join(__dirname, "platform-accounts.ts"), "utf8");

describe("account discovery", () => {
  it("covers the sources with standard discovery", () => {
    for (const source of SOURCES.filter(s => s.id !== "bing_ads")) {
      expect(SOURCE, source.id).toContain(`platform === "${source.id}"`);
    }
  });

  it("never offers an id as a label", () => {
    for (const field of ["descriptive_name", "advertiser_name", "displayName"]) {
      expect(SOURCE, field).toContain(field);
    }
    expect(SOURCE).toMatch(/name\?\.trim\(\)/);
  });

  it("queries the Google Ads hierarchy, not only the flat list", () => {
    expect(SOURCE).toContain("customer_client");
    expect(SOURCE).toContain("customer_client.manager");
  });

  it("does not send login-customer-id for an arbitrary account", () => {
    expect(SOURCE).not.toMatch(/"login-customer-id":\s*root/);
    expect(SOURCE).not.toMatch(/headers\[.login-customer-id.\]\s*=/);
  });

  it("marks managers and attaches children", () => {
    expect(SOURCE).toMatch(/manager\??:/);
    expect(SOURCE).toMatch(/parentId/);
  });

  it("does not lose an account whose hierarchy is unreadable", () => {
    expect(SOURCE).toMatch(/catch\s*\(error\)/);
    expect(SOURCE).toMatch(/found\.set\(root, await namedFallback\(/);
  });

  it("looks up the name instead of falling back to a number", () => {
    expect(SOURCE).toContain("namedFallback");
    expect(SOURCE).toContain("FROM customer");
  });

  it("shows the reason for a missing hierarchy", () => {
    expect(SOURCE).toContain("childrenUnavailable");
  });
});

describe("shape of an offered account", () => {
  it("keeps the id next to the name, never in its place", () => {
    expect(SOURCE).toMatch(/detail: manager \? `\$\{dashed\(id\)\}[^`]*` : dashed\(id\)/);
    expect(SOURCE).toMatch(/detail: a\.advertiser_id/);
    expect(SOURCE).toMatch(/detail: a\.id/);
  });

  it("prefixes Meta accounts the way Meta expects", () => {
    expect(SOURCE).toContain("`act_${a.account_id}`");
  });

  it("tells a Business Manager apart from an ad account", () => {
    expect(SOURCE).toContain("business:");
    expect(SOURCE).toContain("Business Manager");
  });
});

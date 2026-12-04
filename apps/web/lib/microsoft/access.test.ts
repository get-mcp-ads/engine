import { afterEach, expect, it, vi } from "vitest";
import { requireMicrosoftConnectionAccess, requireMicrosoftAccess } from "./access";
afterEach(() => vi.unstubAllEnvs());
it("opens Microsoft production OAuth to every role; preserves private sandbox and Google QA for managers", () => {
  vi.stubEnv("ADS_BING_MCP_ENABLED", "true"); vi.stubEnv("ADS_BING_ALLOWED_ORG_IDS", "operator");
  const customer = { orgId: "customer", role: "owner" as const };
  expect(() => requireMicrosoftConnectionAccess(customer, "production", "Microsoft")).not.toThrow();
  for (const [environment, identity] of [["sandbox", "Microsoft"], ["production", "Google"], ["bad", "Microsoft"]]) expect(() => requireMicrosoftConnectionAccess(customer, environment, identity)).toThrow();
  expect(() => requireMicrosoftAccess(customer)).toThrow();
  expect(() => requireMicrosoftConnectionAccess({ ...customer, role: "member" }, "production", "Microsoft")).not.toThrow();
  expect(() => requireMicrosoftConnectionAccess({ orgId: "operator", role: "member" }, "sandbox", "Google")).toThrow();
  expect(() => requireMicrosoftConnectionAccess({ ...customer, orgId: "operator" }, "sandbox", "Google")).not.toThrow();
  vi.stubEnv("ADS_BING_MCP_ENABLED", "false");
  expect(() => requireMicrosoftConnectionAccess(customer, "production", "Microsoft")).toThrow();
});

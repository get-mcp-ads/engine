import { afterEach, expect, it, vi } from "vitest";
import { canSelectReddit, canTestReddit, requireRedditAccess, requireRedditConnectionAccess, requireRedditSelection } from "./access";
afterEach(() => vi.unstubAllEnvs());
it("enables every role once released, without exposing the private QA runner", () => {
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "true"); vi.stubEnv("ADS_REDDIT_ALLOWED_ORG_IDS", "own");
  for (const role of ["owner", "admin", "member"] as const) {
    expect(canSelectReddit({ orgId: "customer", role })).toBe(true);
    expect(() => requireRedditConnectionAccess({ orgId: "customer", role })).not.toThrow();
  }
  expect(canTestReddit({ orgId: "customer", role: "owner" })).toBe(false);
  expect(() => requireRedditAccess({ orgId: "customer", role: "owner" })).toThrow();
  expect(canTestReddit({ orgId: "own", role: "member" })).toBe(false);
  expect(canTestReddit({ orgId: "own", role: "admin" })).toBe(true);
});
it("the release switch still closes selection for everyone while preserving private QA", () => {
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "false"); vi.stubEnv("ADS_REDDIT_ALLOWED_ORG_IDS", "own");
  expect(canSelectReddit({ orgId: "own", role: "owner" })).toBe(false);
  expect(() => requireRedditSelection({ orgId: "own", role: "owner" })).toThrow();
  expect(() => requireRedditConnectionAccess({ orgId: "customer", role: "owner" })).toThrow();
  expect(canTestReddit({ orgId: "own", role: "owner" })).toBe(true);
});

import { describe, expect, it, vi, afterEach } from "vitest";
import { createMicrosoftSession, consumeMicrosoftSession } from "./session";
import { canTestMicrosoft } from "./access";
const key = "0".repeat(64);
describe("Microsoft private OAuth binding", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("binds the cookie to the user, workspace, environment and state", () => {
    const s = createMicrosoftSession("org", "user", "Google", key);
    expect(consumeMicrosoftSession(s.cookie, s.state, "org", "user", key).identity).toBe("Google");
    for (const [state, org, user] of [[s.state, "other", "user"], [s.state, "org", "other"], ["x".repeat(43), "org", "user"]]) {
      expect(() => consumeMicrosoftSession(s.cookie, state!, org!, user!, key)).toThrow();
    }
    expect(() => consumeMicrosoftSession(s.cookie, s.state, "org", "user", "1".repeat(64))).toThrow();
  });
  it("rejects expired consent", () => {
    vi.useFakeTimers();
    try {
      const s = createMicrosoftSession("org", "user", "Google", key);
      vi.advanceTimersByTime(600001);
      expect(() => consumeMicrosoftSession(s.cookie, s.state, "org", "user", key)).toThrow();
    } finally { vi.useRealTimers(); }
  });
  it("requires both an authorized workspace and permission to manage connections", () => {
    vi.stubEnv("ADS_BING_ALLOWED_ORG_IDS", "org");
    expect(canTestMicrosoft({ orgId: "org", role: "owner" })).toBe(true);
    expect(canTestMicrosoft({ orgId: "other", role: "owner" })).toBe(false);
    expect(canTestMicrosoft({ orgId: "org", role: "member" })).toBe(false);
  });
});

it("preserves the chosen production environment inside the authenticated state", () => {
  const s = createMicrosoftSession("org", "user", "Microsoft", key, "production");
  expect(consumeMicrosoftSession(s.cookie, s.state, "org", "user", key)).toMatchObject({ identity: "Microsoft", environment: "production" });
});
it("keeps existing sandbox links in the sandbox and rejects unknown environments", () => {
  const s = createMicrosoftSession("org", "user", "Google", key);
  expect(consumeMicrosoftSession(s.cookie, s.state, "org", "user", key).environment).toBe("sandbox");
  expect(() => createMicrosoftSession("org", "user", "Google", key, "other" as "sandbox")).toThrow("invalid_environment");
});

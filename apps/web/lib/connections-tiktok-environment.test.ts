import { afterEach, beforeEach, expect, it, vi } from "vitest";
const query = vi.hoisted(() => vi.fn());
vi.mock("./workspace-db", () => ({ workspaceSql: query }));
import { saveConnection } from "./connections";
beforeEach(() => { query.mockReset(); vi.stubEnv("TOKEN_ENCRYPTION_KEY", "ab".repeat(32)); });
afterEach(() => vi.unstubAllEnvs());

it.each(["tiktok_ads", "meta_ads"] as const)("binds the same-login lookup to production only for %s", async platform => {
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "new-production-connection" }]);
  const saved = await saveConnection("org", platform, { accessToken: "fixture", refreshToken: null, expiresIn: null, scope: null, raw: {} }, [{ id: "123", label: "Fixture" }]);
  const [parts, ...values] = query.mock.calls[0];
  expect(parts.join("?")).toContain("AND (? OR coalesce(metadata->>'tiktokEnvironment',metadata->>'environment','production')='production')");
  expect(values).toEqual(["org", platform, null, null, platform !== "tiktok_ads", true, null, '["123"]']);
  expect(query.mock.calls[1][3]).toBeNull();
  expect(saved).toBe("new-production-connection");
});

it("keeps a member's same-login lookup to the logins they connected, and records them as its creator", async () => {
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "member-connection" }]).mockResolvedValueOnce([]);
  const saved = await saveConnection("org", "meta_ads", { accessToken: "fixture", refreshToken: null, expiresIn: null, scope: null, raw: {} }, [{ id: "123", label: "Fixture" }], undefined, undefined, { userId: "user-1", scoped: true });
  const [parts, ...values] = query.mock.calls[0];
  expect(parts.join("?")).toContain("AND (? OR created_by=?::uuid)");
  expect(values.slice(5, 7)).toEqual([false, "user-1"]);
  const [creator, ...ids] = query.mock.calls[2];
  expect(creator.join("?")).toContain("SET created_by=?::uuid");
  expect(creator.join("?")).toContain("created_by IS NULL");
  expect(ids).toEqual(["user-1", "org", "member-connection"]);
  expect(saved).toBe("member-connection");
});

it("never claims a login it only refreshed", async () => {
  query.mockResolvedValueOnce([{ id: "existing" }]).mockResolvedValueOnce([{ id: "existing" }]);
  await saveConnection("org", "meta_ads", { accessToken: "fixture", refreshToken: null, expiresIn: null, scope: null, raw: {} }, [{ id: "123", label: "Fixture" }], undefined, undefined, { userId: "user-1", scoped: false });
  expect(query).toHaveBeenCalledTimes(2);
});

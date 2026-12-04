import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { encryptToken, decryptToken } from "@get-mcp-ads/db/crypto";
import { CLOUD_SCOPES } from "@get-mcp-ads/db/launcher";
import type { Workspace } from "@/lib/workspace";

const { sql } = vi.hoisted(() => ({ sql: vi.fn() }));
vi.mock("@/lib/data-api", () => ({ dataSql: sql }));
import { sourceCredentials } from "./source-credentials";

const key = "1".repeat(64);
const id = crypto.randomUUID();
const grantId = crypto.randomUUID();
const workspace = { orgId: crypto.randomUUID(), workspaceId: crypto.randomUUID() } as Workspace;
let scopes: readonly string[];
let encrypted: string;
let storedEncrypted: string;
let revision = 1;
let refreshRequired = false;
let authorized = true;
let claim = true;
let persist = true;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", key);
  vi.stubEnv("LAUNCHER_FIGMA_CLIENT_ID", "fixture-id");
  vi.stubEnv("LAUNCHER_FIGMA_CLIENT_SECRET", "fixture-secret");
  vi.stubGlobal("fetch", vi.fn());
  scopes = CLOUD_SCOPES.figma;
  claim = true;
  persist = true;
  revision = 1;
  refreshRequired = false;
  authorized = true;
  encrypted = encryptToken(JSON.stringify({
    access_token: "expired", refresh_token: "refresh-old", expires_at: Date.now() - 1000,
  }), key);
  storedEncrypted = encrypted;
  sql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("");
    if (query.startsWith("SELECT g.*")) return authorized ? [{
      id: grantId, encrypted_credentials: storedEncrypted, scopes,
      revision, refresh_required: refreshRequired, refreshing: false,
    }] : [];
    if (query.includes("SET refresh_lease=")) return claim ? [{ id: grantId }] : [];
    if (query.includes("SET encrypted_credentials=")) {
      if (!persist) return [];
      storedEncrypted = String(values[0]);
      revision++;
      refreshRequired = false;
      return [{ id: grantId }];
    }
    if (query.includes("SET refresh_required=true")) refreshRequired = true;
    return [];
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("uses Figma's modern refresh endpoint with Basic auth, saves rotated credentials and keeps workspace isolation", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({
    access_token: "fresh", refresh_token: "refresh-new", expires_in: 3600,
    scope: "current_user:read,file_content:read",
  }));
  await expect(sourceCredentials(workspace, id, "figma")).resolves.toMatchObject({ access_token: "fresh" });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe("https://api.figma.com/v1/oauth/token");
  expect(init?.headers).toEqual({
    "Content-Type": "application/x-www-form-urlencoded",
    Authorization: "Basic " + btoa("fixture-id:fixture-secret"),
  });
  expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({ grant_type: "refresh_token", refresh_token: "refresh-old" });
  const read = sql.mock.calls[0];
  expect(read).toContain(workspace.orgId);
  expect(read).toContain(workspace.workspaceId);
  expect(read).toContain("fixture-id");
  expect(read[0].join("")).toContain("c.provider='figma'");
  const claimCall = sql.mock.calls.find(c => c[0].join("").includes("SET refresh_lease="))!;
  expect(claimCall).toContain(workspace.orgId);
  expect(claimCall).toContain(workspace.workspaceId);
  expect(claimCall).toContain(grantId);
  const update = sql.mock.calls.find(c => c[0].join("").includes("SET encrypted_credentials="))!;
  expect(update).toContain(grantId);
  expect(update).toContain(1);
  expect(update).toContain(encrypted);
  const saved = JSON.parse(decryptToken(update[1], key));
  expect(saved).toMatchObject({ access_token: "fresh", refresh_token: "refresh-new" });
  expect(saved.expires_at).toBeGreaterThan(Date.now() + 3_590_000);
  const reads = sql.mock.calls.filter(c => c[0].join("").startsWith("SELECT g.*"));
  expect(reads).toHaveLength(2);
  expect(reads[1]).toContain(workspace.orgId);
  expect(reads[1]).toContain(workspace.workspaceId);
  expect(sql.mock.calls.at(-1)?.[0].join("")).toContain("refresh_until=NULL WHERE id=");
});

it("retains the refresh token when Figma omits it and rejects an explicit incomplete scope", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ access_token: "fresh", expires_in: 3600 }));
  await sourceCredentials(workspace, id, "figma");
  const update = sql.mock.calls.find(c => c[0].join("").includes("SET encrypted_credentials="))!;
  expect(JSON.parse(decryptToken(update[1], key)).refresh_token).toBe("refresh-old");
  sql.mockClear();
  refreshRequired = true;
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ access_token: "fresh", scope: "current_user:read" }));
  await expect(sourceCredentials(workspace, id, "figma")).rejects.toMatchObject({ status: 403 });
  expect(sql.mock.calls.some(c => c[0].join("").includes("SET encrypted_credentials="))).toBe(false);
  expect(sql.mock.calls.at(-1)?.[0].join("")).toContain("refresh_until=NULL WHERE id=");
});

it("refuses insufficient grants and prevents competing refreshes before contacting Figma", async () => {
  scopes = ["current_user:read"];
  await expect(sourceCredentials(workspace, id, "figma")).rejects.toMatchObject({ status: 403 });
  expect(fetch).not.toHaveBeenCalled();
  scopes = CLOUD_SCOPES.figma;
  claim = false;
  await expect(sourceCredentials(workspace, id, "figma")).rejects.toMatchObject({ status: 409 });
  expect(fetch).not.toHaveBeenCalled();
});

it("does not return a refreshed token when another credential revision wins", async () => {
  persist = false;
  vi.mocked(fetch).mockResolvedValue(Response.json({ access_token: "fresh", expires_in: 3600 }));
  await expect(sourceCredentials(workspace, id, "figma")).rejects.toMatchObject({ status: 409 });
  expect(sql.mock.calls.at(-1)?.[0].join("")).toContain("refresh_until=NULL WHERE id=");
});

it("preserves the global rotated token but rejects a caller revoked during refresh", async () => {
  vi.mocked(fetch).mockImplementation(async () => {
    authorized = false;
    return Response.json({ access_token: "fresh", refresh_token: "rotated", expires_in: 3600 });
  });
  await expect(sourceCredentials(workspace, id, "figma")).rejects.toMatchObject({ status: 403 });
  expect(JSON.parse(decryptToken(storedEncrypted, key))).toMatchObject({
    access_token: "fresh", refresh_token: "rotated",
  });
  expect(sql.mock.calls.filter(c => c[0].join("").startsWith("SELECT g.*"))).toHaveLength(2);
  expect(sql.mock.calls.at(-1)?.[0].join("")).toContain("refresh_until=NULL WHERE id=");
});

it.each([429, 500])("keeps temporary Figma failures retryable (%s) and releases the lease", async status => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status }));
  await expect(sourceCredentials(workspace, id, "figma")).rejects.toMatchObject({ status: 503, code: "SOURCE_RETRY", retryAfterSeconds: 30, retryAt: expect.any(String) });
  expect(sql.mock.calls.some(c => c[0].join("").includes("SET encrypted_credentials="))).toBe(false);
  expect(sql.mock.calls.at(-1)?.[0].join("")).toContain("refresh_until=NULL WHERE id=");
});

it("preserves a multi-day Figma retry deadline without changing refresh or token persistence", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 429, headers: { "retry-after": "392719" } }));
  const before = Date.now();
  const error = await sourceCredentials(workspace, id, "figma").catch(error => error);
  expect(error).toMatchObject({ status: 503, code: "SOURCE_RETRY", retryAfterSeconds: 392719 });
  expect(Date.parse(error.retryAt)).toBeGreaterThanOrEqual(before + 392719000);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(sql.mock.calls.some(c => c[0].join("").includes("SET encrypted_credentials="))).toBe(false);
});

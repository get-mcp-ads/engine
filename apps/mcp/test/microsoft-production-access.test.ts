import { afterEach, expect, it, vi } from "vitest";
import { callTool, listTools } from "../src/gateway";
import { configFor, type ConnectionRecord } from "../src/credentials";
import * as crypto from "../src/crypto";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";
const account: BoundAccount = { orgId: "customer", clerkUserId: "user", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true };
const row: ConnectionRecord = { platform: "bing_ads", account_ids: ["42"], encrypted_access_token: "encrypted", encrypted_refresh_token: "encrypted-refresh", metadata: { environment: "production", identityProvider: "Microsoft", available: [{ id: "42", customerId: "24" }, { id: "99", customerId: "98" }] } };
const sql = vi.fn(async () => [row]) as unknown as Sql;
const payload = (r: any) => JSON.parse(r.content.find((x: any) => x.type === "text").text);
afterEach(() => vi.restoreAllMocks());
it("opens the production catalog without the sandbox allowlist and reports the write gate truthfully", async () => {
  const env = { ADS_BING_MCP_ENABLED: "true" };
  const result = payload(await callTool("get_capabilities", { platform: "bing_ads" }, account, sql, env));
  expect(result.tools.filter((t: any) => !t.write).every((t: any) => t.available)).toBe(true);
  expect(result.tools.filter((t: any) => t.write).every((t: any) => t.restrictions.includes("deployment_read_only"))).toBe(true);
  expect((await listTools(sql, account, undefined, env)).some(t => t.name === "bing_get_campaigns")).toBe(true);
  const enabled = payload(await callTool("get_capabilities", { platform: "bing_ads" }, account, sql, { ...env, ADS_BING_PRODUCTION_WRITES_ENABLED: "true" }));
  expect(enabled.tools.every((t: any) => t.available)).toBe(true);
});
it("rejects production writes before decrypting tokens or contacting Microsoft while the server gate is closed", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch"), decrypt = vi.spyOn(crypto, "decryptToken");
  const r = await callTool("run_tool", { name: "bing_create_campaign", arguments: { accountId: "42", confirm: true, allowProductionWrites: true } }, account, sql, { ADS_BING_MCP_ENABLED: "true" });
  expect(r.isError).toBe(true); expect(JSON.stringify(r)).toContain("production writes are not enabled");
  expect(decrypt).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
});
it("binds the production client to the real developer token and only selected account/customer pairs", async () => {
  vi.spyOn(crypto, "decryptToken").mockResolvedValue("decrypted");
  const env = { TOKEN_ENCRYPTION_KEY: "key", ADS_BING_CLIENT_ID: "client", ADS_BING_CLIENT_SECRET: "secret", ADS_BING_DEVELOPER_TOKEN: "own-token", ADS_BING_PRODUCTION_WRITES_ENABLED: "true" };
  expect(await configFor("bing_ads", row, env, { environment: "sandbox", allowedAccounts: { "99": "98" } })).toMatchObject({ environment: "production", developerToken: "own-token", allowProductionWrites: true, allowedAccounts: { "42": "24" } });
  await expect(configFor("bing_ads", row, { ...env, ADS_BING_DEVELOPER_TOKEN: "BBD37VB98" })).rejects.toThrow("developer token");
});

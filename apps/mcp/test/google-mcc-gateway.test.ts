import { afterEach, describe, expect, it, vi } from "vitest";
import { callTool, type GatewayContext } from "../src/gateway";
import type { ConnectionRecord } from "../src/credentials";
import * as crypto from "../src/crypto";
import type { Sql } from "../src/db";
import type { BoundAccount, Env } from "../src/types";

const CUSTOMER = "9900000003";
const MANAGER = "9900000004";
const OTHER_CUSTOMER = "4709368658";
const OTHER_MANAGER = "9900000007";
const QUERY = "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer LIMIT 1";
const account: BoundAccount = {
  orgId: "org-a", workspaceId: "workspace-a", clerkUserId: "user-a",
  plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true,
};
const env: Env = {
  TOKEN_ENCRYPTION_KEY: "test-key", ADS_GOOGLE_CLIENT_ID: "test-client",
  ADS_GOOGLE_CLIENT_SECRET: "test-secret", ADS_GOOGLE_DEVELOPER_TOKEN: "test-developer",
};

function setup() {
  const row: ConnectionRecord = {
    platform: "google_ads", account_ids: [CUSTOMER, OTHER_CUSTOMER],
    encrypted_access_token: null, encrypted_refresh_token: "encrypted-refresh",
    metadata: { available: [
      { id: MANAGER, manager: true },
      { id: OTHER_MANAGER, manager: true },
      { id: CUSTOMER, parentId: MANAGER },
      { id: OTHER_CUSTOMER, parentId: OTHER_MANAGER },
    ] },
  };
  const workspaceIds = [CUSTOMER];
  const sql = vi.fn(async (strings: TemplateStringsArray) => {
    const statement = strings.join("?");
    if (statement.includes("FROM ad_connections")) return [row];
    if (statement.includes("FROM workspace_accounts")) {
      return workspaceIds.map(account_id => ({ platform: "google_ads", account_id }));
    }
    if (statement.includes("INSERT INTO rate_windows")) return [{ units: 1 }];
    return [];
  }) as unknown as Sql;
  const decrypt = vi.spyOn(crypto, "decryptToken").mockResolvedValue("test-refresh");
  const requests: { customerId: string; manager: string | null; query: string }[] = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "test-access", expires_in: 3600 });
    }
    const customerId = url.match(/\/customers\/(\d+)\/googleAds:searchStream$/)?.[1];
    if (!customerId) throw new Error(`Unexpected URL: ${url}`);
    const manager = new Headers(init?.headers).get("login-customer-id");
    requests.push({ customerId, manager, query: JSON.parse(String(init?.body)).query });
    const available = row.metadata?.available as { id: string; parentId?: string; loginCustomerId?: string }[];
    const target = available.find(a => a.id === customerId);
    const expected = target?.loginCustomerId ?? target?.parentId ?? null;
    if (manager !== expected) {
      return Response.json({ error: { code: 403, status: "PERMISSION_DENIED", details: [{
        errors: [{ errorCode: { authorizationError: "USER_PERMISSION_DENIED" },
          message: "The manager's customer id must be set in the login-customer-id header." }],
      }] } }, { status: 403 });
    }
    return Response.json([{ results: [{ customer: { id: customerId } }] }]);
  });
  vi.stubGlobal("fetch", fetcher);
  const run = (customerId = CUSTOMER, context?: GatewayContext, who = account) => callTool(
    "run_tool", { name: "google_ads_run_gaql", arguments: { customerId, query: QUERY } },
    who, sql, env, undefined, undefined, context,
  );
  return { row, workspaceIds, sql, decrypt, fetcher, requests, run };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Google Ads MCC routing through workspace authorization", () => {
  it("routes a nested descendant through its root while only the client is selected", async () => {
    const { row, run, requests, sql } = setup();
    row.account_ids = [CUSTOMER];
    row.metadata = { available: [
      { id: MANAGER, manager: true },
      { id: OTHER_MANAGER, manager: true, parentId: MANAGER, loginCustomerId: MANAGER },
      { id: CUSTOMER, loginCustomerId: MANAGER },
    ] };
    expect((await run()).isError).not.toBe(true);
    expect(requests[0].manager).toBe(MANAGER);
    const health = await callTool("google_ads_health_check", {}, account, sql, env);
    expect(health.structuredContent?.result).toMatchObject({ status: "ok", accessibleCustomerCount: 1 });
    expect(requests.every(r => r.manager === MANAGER)).toBe(true);
    expect(JSON.stringify(health)).not.toContain(MANAGER);
  });

  it.each([CUSTOMER, "990-000-0003", `customers/${CUSTOMER}`])(
    "sends the stored MCC for selected customer %s even when the MCC is not selected",
    async customerId => {
      const { run, requests } = setup();
      const result = await run(customerId);
      expect(result.isError).not.toBe(true);
      expect(requests).toEqual([{ customerId: CUSTOMER, manager: MANAGER, query: QUERY }]);
    },
  );

  it.each([MANAGER, OTHER_MANAGER, OTHER_CUSTOMER])("denies unselected account %s before decrypting or fetching", async customerId => {
    const { run, decrypt, fetcher } = setup();
    const result = await run(customerId);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("ACCOUNT_NOT_ALLOWED");
    expect(decrypt).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("routes each selected customer through its own manager", async () => {
    const { workspaceIds, run, requests } = setup();
    workspaceIds.push(OTHER_CUSTOMER);
    const context: GatewayContext = {};
    expect((await run(CUSTOMER, context)).isError).not.toBe(true);
    expect((await run(OTHER_CUSTOMER, context)).isError).not.toBe(true);
    expect(requests.map(r => r.manager)).toEqual([MANAGER, OTHER_MANAGER]);
  });

  it("does not add a manager for a directly accessible customer", async () => {
    const { row, run, requests } = setup();
    row.metadata = { available: [{ id: CUSTOMER }, { id: MANAGER, manager: true }] };
    expect((await run()).isError).not.toBe(true);
    expect(requests[0].manager).toBeNull();
  });

  it("keeps the organization connection and public account list unchanged", async () => {
    const { row, sql, run } = setup();
    const before = structuredClone(row);
    await run();
    expect(row).toEqual(before);
    const result = await callTool("list_accounts", {}, account, sql, env);
    const content = result.content.find(c => c.type === "text");
    if (!content || content.type !== "text") throw new Error("Missing account list");
    expect(JSON.parse(content.text).connections[0].allowedAccounts).toEqual([CUSTOMER]);
    expect(content.text).not.toContain(MANAGER);
    expect(content.text).not.toContain(OTHER_CUSTOMER);
  });

  it("discovers selected MCC children without advertising their managers or siblings", async () => {
    const { sql, requests } = setup();
    const result = await callTool("google_ads_list_accounts", {}, account, sql, env);
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result)).toContain(CUSTOMER);
    expect(JSON.stringify(result)).not.toContain(OTHER_CUSTOMER);
    expect(JSON.stringify(result)).not.toContain(MANAGER);
    expect(requests).toHaveLength(1);
    expect(requests[0].manager).toBe(MANAGER);
  });

  it("continues to route calls without a workspace", async () => {
    const { run, requests } = setup();
    expect((await run(CUSTOMER, undefined, { ...account, workspaceId: undefined })).isError).not.toBe(true);
    expect(requests[0].manager).toBe(MANAGER);
  });
});

it("uses each Google identity's own refresh token and MCC without replacing the other", async()=>{
 const rows:ConnectionRecord[]=[
  {id:'connection-a',platform:'google_ads',account_ids:[CUSTOMER],encrypted_access_token:null,encrypted_refresh_token:'refresh-a',metadata:{available:[{id:CUSTOMER,parentId:MANAGER},{id:MANAGER,manager:true}]}},
  {id:'connection-b',platform:'google_ads',account_ids:[OTHER_CUSTOMER],encrypted_access_token:null,encrypted_refresh_token:'refresh-b',metadata:{available:[{id:OTHER_CUSTOMER,parentId:OTHER_MANAGER},{id:OTHER_MANAGER,manager:true}]}},
 ];
 const sql=vi.fn(async(strings:TemplateStringsArray)=>{
  const q=strings.join('?');if(q.includes('FROM ad_connections'))return rows;
  if(q.includes('FROM workspace_accounts'))return [CUSTOMER,OTHER_CUSTOMER].map(account_id=>({platform:'google_ads',account_id}));
  if(q.includes('INSERT INTO rate_windows'))return [{units:1}];return [];
 }) as unknown as Sql;
 vi.spyOn(crypto,'decryptToken').mockImplementation(async value=>value);
 const requests:{customer:string;authorization:string|null;manager:string|null}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(input,init)=>{
  const url=String(input);
  if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:new URLSearchParams(String(init.body)).get('refresh_token')+'-access',expires_in:3600});
  const customer=url.match(/customers\/(\d+)\//)?.[1]||'';
  requests.push({customer,authorization:new Headers(init.headers).get('authorization'),manager:new Headers(init.headers).get('login-customer-id')});
  return Response.json([{results:[{customer:{id:customer}}]}]);
 }));
 for(const customerId of [OTHER_CUSTOMER,CUSTOMER])expect((await callTool('google_ads_run_gaql',{customerId,query:QUERY},account,sql,env)).isError).not.toBe(true);
 expect(requests).toEqual([{customer:OTHER_CUSTOMER,authorization:'Bearer refresh-b-access',manager:OTHER_MANAGER},{customer:CUSTOMER,authorization:'Bearer refresh-a-access',manager:MANAGER}]);
 const list=await callTool('google_ads_list_accounts',{},account,sql,env);
 expect(JSON.stringify(list)).toContain(CUSTOMER);expect(JSON.stringify(list)).toContain(OTHER_CUSTOMER);expect(JSON.stringify(list)).not.toContain('refresh-');
});

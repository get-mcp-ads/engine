vi.mock("./oidc-identity",()=>({consentIdentity:vi.fn(async()=>null)}));
import { afterEach, describe, expect, it, vi } from "vitest";
const {access,execute} = vi.hoisted(()=>({access:vi.fn(),execute:vi.fn()}));
vi.mock("@get-mcp-ads/db/workspaces",()=>({workspaceAccess:access}));
vi.mock("./workspace-db",()=>({workspaceSql:vi.fn(async()=>[{n:2}])}));
vi.mock("./db",()=>({db:()=>({execute})}));
import { createAuthorizationCode } from "./mcp-oauth";
const A="10000000-0000-4000-8000-000000000001",B="10000000-0000-4000-8000-000000000002";
const input={orgId:A,userId:B,clientId:"client",redirectUri:"https://claude.test/callback",codeChallenge:"p".repeat(43),workspaceId:A};
afterEach(()=>vi.resetAllMocks());
describe("explicit workspace consent",()=>{
 it("validates every chosen workspace against live user membership before issuing a code",async()=>{
   access.mockResolvedValue({});execute.mockResolvedValue([]);
   const code=await createAuthorizationCode({...input,workspaceIds:[A,B,A]});
   expect(code.length).toBeGreaterThan(30);expect(access).toHaveBeenCalledTimes(2);expect(access.mock.calls.map(c=>c.slice(1))).toEqual([[A,B,A],[A,B,B]]);expect(execute).toHaveBeenCalledOnce();
 });
 it.each([{ids:[]},{ids:["forged-id"]}])("rejects empty or malformed selection %j",async ({ids})=>{
   await expect(createAuthorizationCode({...input,workspaceIds:ids as string[]})).rejects.toThrow();expect(execute).not.toHaveBeenCalled();
 });
 it("rejects a foreign or revoked workspace instead of silently authorizing a subset",async()=>{
   access.mockImplementation(async(_sql,_org,_user,id)=>{if(id===B)throw new Error("WORKSPACE_FORBIDDEN");return {};});
   await expect(createAuthorizationCode({...input,workspaceIds:[A,B]})).rejects.toThrow("WORKSPACE_FORBIDDEN");expect(execute).not.toHaveBeenCalled();
 });
 it("keeps the legacy single workspace default for internal callers",async()=>{
   access.mockResolvedValue({});execute.mockResolvedValue([]);await createAuthorizationCode(input);expect(access).toHaveBeenCalledOnce();expect(access.mock.calls[0][3]).toBe(A);
 });
});

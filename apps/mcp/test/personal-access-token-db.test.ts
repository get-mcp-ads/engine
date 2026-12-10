import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { PERSONAL_TOKEN_CLIENT, READ_ONLY_SCOPE } from "@get-mcp-ads/db/oauth";
import { authenticateBearer } from "../src/oauth";
import { sha256Hex, type Sql } from "../src/db";

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
const ISS = "https://mcp.example.com";

describe.skipIf(!local)("personal access tokens on the gateway", () => {
  const db = new Client({ connectionString: url });
  const run = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query(parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""), values)).rows) as unknown as Sql;
  let org = "", owner = "", member = "", main = "", client = "";

  const issue = async (input: { user: string; scope: string; all?: boolean; ids?: string[]; expires?: string | null; resource?: string }) => {
    const bearer = `gma_pat_${crypto.randomUUID()}`;
    const ids = input.ids ?? [main, client];
    await run`INSERT INTO mcp_tokens(all_workspaces,workspace_ids,workspace_id,org_id,user_id,token_hash,client_id,label,expires_at,oauth_scope,resource)
      VALUES(${input.all ?? true},${ids},${ids[0]},${org},${input.user},${await sha256Hex(bearer)},${`${PERSONAL_TOKEN_CLIENT}:${crypto.randomUUID()}`},'Hark',
        ${input.expires === undefined ? new Date(Date.now() + 86_400_000).toISOString() : input.expires},${input.scope},${input.resource ?? `${ISS}/mcp`})`;
    return bearer;
  };
  const auth = (bearer: string, path = "/mcp") =>
    authenticateBearer(run, new Request(`${ISS}${path}`, { headers: { authorization: `Bearer ${bearer}` } }), { MCP_ISSUER: ISS });

  beforeAll(async () => {
    await db.connect();
    await db.query("BEGIN");
    org = crypto.randomUUID();
    await run`INSERT INTO orgs(id,name,plan) VALUES(${org},'Personal tokens','enterprise')`;
    main = String((await run`UPDATE workspaces SET name='Main' WHERE org_id=${org} AND is_default RETURNING id`)[0]?.id
      ?? (await run`INSERT INTO workspaces(org_id,name,is_default) VALUES(${org},'Main',true) RETURNING id`)[0].id);
    client = String((await run`INSERT INTO workspaces(org_id,name) VALUES(${org},'Client A') RETURNING id`)[0].id);
    owner = crypto.randomUUID();
    member = crypto.randomUUID();
    await run`INSERT INTO users(id,clerk_user_id) VALUES(${owner},${"pat_" + owner}),(${member},${"pat_" + member})`;
    await run`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${owner},'owner'),(${org},${member},'member')`;
    await run`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${org},${client},${member},'read')`;
  });
  afterAll(async () => {
    await db.query("ROLLBACK");
    await db.end();
  });

  it("accepts a read and write token with the owner's rights", async () => {
    const account = await auth(await issue({ user: owner, scope: "mcp" }));
    expect(account?.workspaces?.map((w) => [w.name, w.permission])).toEqual([["Client A", "write"], ["Main", "write"]]);
    expect(account?.clientId?.startsWith(`${PERSONAL_TOKEN_CLIENT}:`)).toBe(true);
    expect(account?.readOnly).toBeUndefined();
  });

  it("lowers every workspace to read for a read only token", async () => {
    const account = await auth(await issue({ user: owner, scope: `mcp ${READ_ONLY_SCOPE}` }));
    expect(account?.workspaces?.map((w) => w.permission)).toEqual(["read", "read"]);
    expect(account?.readOnly).toBe(true);
    const single = await auth(await issue({ user: owner, scope: `mcp ${READ_ONLY_SCOPE}`, all: false, ids: [main] }));
    expect(single?.permission).toBe("read");
    expect(single?.writableMember).toBe(true);
    const reader = await auth(await issue({ user: member, scope: `mcp ${READ_ONLY_SCOPE}`, all: false, ids: [client] }));
    expect(reader?.readOnly).toBe(true);
    expect(reader?.writableMember).toBeUndefined();
  });

  it("never grants more than the person holds", async () => {
    const account = await auth(await issue({ user: member, scope: "mcp" }));
    expect(account?.workspaces?.map((w) => [w.name, w.permission])).toEqual([["Client A", "read"]]);
  });

  it("works on the per-source endpoints, not on the ChatGPT plugin's", async () => {
    const bearer = await issue({ user: owner, scope: "mcp" });
    expect(await auth(bearer, "/meta-ads/mcp")).not.toBeNull();
    expect(await auth(bearer, "/chatgpt/mcp")).toBeNull();
  });

  it("keeps working without an expiry and stops once expired or revoked", async () => {
    expect(await auth(await issue({ user: owner, scope: "mcp", expires: null }))).not.toBeNull();
    expect(await auth(await issue({ user: owner, scope: "mcp", expires: new Date(Date.now() - 1000).toISOString() }))).toBeNull();
    const bearer = await issue({ user: owner, scope: "mcp" });
    await run`UPDATE mcp_tokens SET revoked_at=now() WHERE token_hash=${await sha256Hex(bearer)}`;
    expect(await auth(bearer)).toBeNull();
  });
});

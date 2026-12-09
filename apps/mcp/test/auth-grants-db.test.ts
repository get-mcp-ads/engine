import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { authenticateBearer } from "../src/oauth";
import { sha256Hex, type Sql } from "../src/db";

const url = process.env.DATABASE_URL_TEST;
const local = !!url && /localhost|127\.0\.0\.1/.test(url);
const ISS = "https://mcp.example.com";

type Member = { role?: "owner" | "admin" | "member"; client?: "read" | "write"; archived?: "read" | "write"; main?: "read" | "write" };
const MEMBERS: Record<string, Member> = {
  owner: { role: "owner" },
  admin: { role: "admin" },
  member_read_client: { role: "member", client: "read" },
  member_write_all: { role: "member", client: "write", archived: "write", main: "write" },
  member_without_grant: { role: "member" },
  not_a_member: {},
};
type TokenShape = { workspace: "main" | "client" | "archived"; list: ("main" | "client" | "archived")[] | null; all: boolean };
const TOKENS: Record<string, TokenShape> = {
  all: { workspace: "main", list: null, all: true },
  list_every: { workspace: "main", list: ["main", "client", "archived"], all: false },
  list_client: { workspace: "main", list: ["client"], all: false },
  list_empty: { workspace: "main", list: [], all: false },
  single_main: { workspace: "main", list: null, all: false },
  single_client: { workspace: "client", list: null, all: false },
  single_archived: { workspace: "archived", list: null, all: false },
};

type Query = (parts: TemplateStringsArray, ...values: unknown[]) => Promise<Record<string, unknown>[]>;

describe.skipIf(!local)("token and workspace rights read in one query", () => {
  const db = new Client({ connectionString: url });
  const run: Query = async (parts, ...values) =>
    (await db.query(parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""), values)).rows;
  const sql = run as unknown as Sql;
  const previousPath = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
    (await run(parts, ...values)).map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "grants")))) as unknown as Sql;
  const cases: { label: string; bearer: string }[] = [];

  beforeAll(async () => {
    await db.connect();
    await db.query("BEGIN");
    for (const orgKey of ["first", "second"]) {
      const org = crypto.randomUUID();
      await run`INSERT INTO orgs(id,name) VALUES(${org},${"Rights " + orgKey})`;
      const ids = {
        main: String((await run`UPDATE workspaces SET name='Main' WHERE org_id=${org} AND is_default RETURNING id`)[0]?.id ?? (await run`INSERT INTO workspaces(org_id,name,is_default) VALUES(${org},'Main',true) RETURNING id`)[0].id),
        client: String((await run`INSERT INTO workspaces(org_id,name) VALUES(${org},'Client A') RETURNING id`)[0].id),
        archived: String((await run`INSERT INTO workspaces(org_id,name,archived_at) VALUES(${org},'Old client',now()) RETURNING id`)[0].id),
      };
      for (const [memberKey, member] of Object.entries(MEMBERS)) {
        const user = crypto.randomUUID();
        await run`INSERT INTO users(id,clerk_user_id) VALUES(${user},${"rights_" + user})`;
        if (member.role) await run`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},${member.role})`;
        for (const key of ["client", "archived", "main"] as const) {
          const permission = member[key];
          if (permission) await run`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${org},${ids[key]},${user},${permission})`;
        }
        for (const [tokenKey, shape] of Object.entries(TOKENS)) {
          const bearer = `rights-${crypto.randomUUID()}`;
          const list = shape.list ? shape.list.map((key) => ids[key]) : null;
          await run`INSERT INTO mcp_tokens(org_id,user_id,token_hash,workspace_id,workspace_ids,all_workspaces,oauth_scope,resource,expires_at)
            VALUES(${org},${user},${await sha256Hex(bearer)},${ids[shape.workspace]},${list},${shape.all},'mcp',${`${ISS}/mcp`},now()+interval '1 hour')`;
          cases.push({ label: `${orgKey} / ${memberKey} / ${tokenKey}`, bearer });
        }
      }
    }
  });
  afterAll(async () => { await db.query("ROLLBACK"); await db.end(); });

  const auth = (database: Sql, bearer: string) => authenticateBearer(database, new Request(`${ISS}/mcp`, { headers: { authorization: `Bearer ${bearer}` } }), { MCP_ISSUER: ISS });

  it("grants exactly what the previous per-variant reads granted, for every role and token shape", async () => {
    expect(cases.length).toBe(2 * Object.keys(MEMBERS).length * Object.keys(TOKENS).length);
    const differences: string[] = [];
    let granted = 0, refused = 0;
    for (const c of cases) {
      const joined = await auth(sql, c.bearer);
      const previous = await auth(previousPath, c.bearer);
      if (JSON.stringify(joined) !== JSON.stringify(previous)) differences.push(`${c.label}: ${JSON.stringify(joined)} vs ${JSON.stringify(previous)}`);
      if (joined) granted++; else refused++;
    }
    expect(differences).toEqual([]);
    expect(granted).toBeGreaterThan(10);
    expect(refused).toBeGreaterThan(10);
  });

  it("reads the token and its rights in a single database round trip", async () => {
    let queries = 0;
    const counting = (async (parts: TemplateStringsArray, ...values: unknown[]) => { queries++; return run(parts, ...values); }) as unknown as Sql;
    const owner = cases.find((c) => c.label === "first / owner / all")!;
    expect(await auth(counting, owner.bearer)).not.toBeNull();
    expect(queries).toBe(1);
  });

  it("applies an archived workspace, a removed grant and a revoked token on the very next call", async () => {
    const member = cases.find((c) => c.label === "first / member_read_client / list_client")!;
    const granted = await auth(sql, member.bearer);
    expect(granted?.workspaces).toHaveLength(1);
    await run`DELETE FROM workspace_memberships WHERE user_id=${granted!.userId}`;
    expect(await auth(sql, member.bearer)).toBeNull();
    const owner = cases.find((c) => c.label === "first / owner / all")!;
    const before = await auth(sql, owner.bearer);
    expect(before?.workspaces?.map((w) => w.name)).toEqual(["Client A", "Main"]);
    await run`UPDATE workspaces SET archived_at=now() WHERE id=${before!.workspaces!.find((w) => w.name === "Client A")!.id}`;
    expect((await auth(sql, owner.bearer))?.workspaces?.map((w) => w.name)).toEqual(["Main"]);
    await run`UPDATE mcp_tokens SET revoked_at=now() WHERE token_hash=${await sha256Hex(owner.bearer)}`;
    expect(await auth(sql, owner.bearer)).toBeNull();
  });
});

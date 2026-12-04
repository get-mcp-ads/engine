import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  database: null as unknown,
  currentUser: vi.fn(),
  cookieValues: new Map<string, string>(),
}));
vi.mock("./db", () => ({ db: () => mock.database }));
vi.mock("@/lib/auth", () => ({ currentUser: mock.currentUser }));
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (key: string) => mock.cookieValues.has(key) ? { value: mock.cookieValues.get(key) } : undefined,
  set: (key: string, value: string) => mock.cookieValues.set(key, value),
}) }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { provisionWorkspace, requireWorkspace, workspaceFor } from "./workspace";
import { acceptInviteAction } from "../app/invite/[token]/actions";

const url = process.env.ORG_PROVISIONING_DATABASE_URL_TEST;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
  throw new Error("Organization provisioning tests require local PostgreSQL");
}
describe.skipIf(!url)("organization-only provisioning", () => {
  const schema = `provision_${randomUUID().replaceAll("-", "")}`;
  const pool = new Pool({ connectionString: url, max: 1, options: `-c search_path=${schema},public` });
  const database = drizzle(pool);

  beforeAll(async () => {
    mock.database = database;
    await pool.query(`
      CREATE SCHEMA ${schema};
      CREATE TYPE membership_role AS ENUM ('owner','admin','member');
      CREATE TYPE plan AS ENUM ('free','starter','pro','team','enterprise');
      CREATE TABLE users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),clerk_user_id text UNIQUE NOT NULL,email text,name text);
      CREATE TABLE orgs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,plan plan NOT NULL DEFAULT 'free',
        referred_by_org_id uuid REFERENCES orgs(id),created_at timestamptz NOT NULL DEFAULT now(),
        extra_accounts integer NOT NULL DEFAULT 0,extra_seats integer NOT NULL DEFAULT 0,
        enterprise_seat_limit integer,legacy_pro_seats integer NOT NULL DEFAULT 0,pending_plan text);
      CREATE TABLE memberships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL REFERENCES orgs(id),
        user_id uuid NOT NULL REFERENCES users(id),role membership_role NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(org_id,user_id));
      CREATE UNIQUE INDEX memberships_single_owner_idx ON memberships(user_id) WHERE role='owner';
      CREATE TABLE workspaces(id uuid PRIMARY KEY,org_id uuid NOT NULL REFERENCES orgs(id),name text NOT NULL,
        is_default boolean NOT NULL DEFAULT false,archived_at timestamptz,created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE workspace_memberships(workspace_id uuid REFERENCES workspaces(id),user_id uuid REFERENCES users(id),permission text);
      CREATE TABLE invitations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL REFERENCES orgs(id),
        email text NOT NULL,role membership_role NOT NULL,token_hash text NOT NULL UNIQUE,
        expires_at timestamptz NOT NULL,accepted_at timestamptz,revoked_at timestamptz,workspace_grants jsonb);
      CREATE TABLE audit_events(org_id uuid,workspace_id uuid,user_id uuid,actor text,action text,resource_id text,after_state jsonb);
      CREATE FUNCTION default_workspace() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        INSERT INTO workspaces(id,org_id,name,is_default) VALUES(NEW.id,NEW.id,'Default workspace',true); RETURN NEW; END; $$;
      CREATE TRIGGER default_workspace AFTER INSERT ON orgs FOR EACH ROW EXECUTE FUNCTION default_workspace();
    `);
    const migration = readFileSync(new URL("../../../packages/db/drizzle/0091_self_hosted_unlimited.sql", import.meta.url), "utf8");
    const acceptance = migration.match(/CREATE OR REPLACE FUNCTION team_accept_invitation[\s\S]*?END \$\$;/)?.[0];
    if (!acceptance) throw new Error("Invitation acceptance migration not found");
    await pool.query(acceptance);
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    mock.cookieValues.clear();
    await pool.query("BEGIN");
  });
  afterEach(async () => { await pool.query("ROLLBACK"); });
  afterAll(async () => {
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
  });

  async function teamUser(role: "admin" | "member" = "admin") {
    const owner = await provisionWorkspace("owner", "owner@example.test", "Team");
    await pool.query("UPDATE orgs SET plan='enterprise',enterprise_seat_limit=20 WHERE id=$1", [owner.orgId]);
    await pool.query("UPDATE workspaces SET name='Shared workspace' WHERE org_id=$1", [owner.orgId]);
    const { rows: [user] } = await pool.query("INSERT INTO users(clerk_user_id,email,name) VALUES('team-user','team@example.test','Team user') RETURNING id");
    await pool.query("INSERT INTO memberships(org_id,user_id,role) VALUES($1,$2,$3)", [owner.orgId,user.id,role]);
    if (role === "member") await pool.query("INSERT INTO workspace_memberships VALUES($1,$2,'read')", [owner.orgId,user.id]);
    mock.currentUser.mockResolvedValue({id:"team-user",firstName:"Team",lastName:"user",primaryEmailAddress:{emailAddress:"team@example.test"}});
    return { orgId: owner.orgId, userId: user.id as string };
  }

  it("creates one personal organization for a new standalone account and updates its profile on replay", async () => {
    const first = await provisionWorkspace("new-user", "old@example.test", "Old name");
    expect(await provisionWorkspace("new-user", "new@example.test", "New name")).toEqual(first);
    expect((await pool.query("SELECT count(*)::int n FROM orgs")).rows[0].n).toBe(1);
    expect((await pool.query("SELECT role FROM memberships")).rows).toEqual([{role:"owner"}]);
    expect((await pool.query("SELECT email,name FROM users")).rows).toEqual([{email:"new@example.test",name:"New name"}]);
  });

  it.each(["admin", "member"] as const)("keeps an existing %s in the team on repeated provisioning and first sign-in", async role => {
    const ids = await teamUser(role);
    for (let i=0;i<3;i++) expect(await provisionWorkspace("team-user", "team@example.test", "Team user")).toEqual(ids);
    const workspace = await requireWorkspace();
    expect(workspace).toMatchObject({...ids,role,plan:"enterprise",workspaceName:"Shared workspace",permission:role==="admin"?"write":"read"});
    expect((await pool.query("SELECT count(*)::int n FROM orgs")).rows[0].n).toBe(1);
    expect((await pool.query("SELECT role FROM memberships WHERE user_id=$1",[ids.userId])).rows).toEqual([{role}]);
  });

  it("ignores a removed personal organization cookie and selects the existing team", async () => {
    const ids = await teamUser();
    mock.cookieValues.set("gma_org",randomUUID());
    mock.cookieValues.set("gma_workspace",randomUUID());
    expect(await requireWorkspace()).toMatchObject({...ids,workspaceId:ids.orgId,role:"admin"});
  });

  it("falls back to an admin membership when provisioning temporarily fails", async () => {
    const ids = await teamUser();
    const execute = vi.spyOn(database,"execute").mockRejectedValueOnce(new Error("temporary write failure"));
    try { expect(await requireWorkspace()).toMatchObject({...ids,role:"admin"}); }
    finally { execute.mockRestore(); }
  });

  it("preserves an existing owner's preferred organization", async () => {
    const ids = await teamUser();
    const personal=(await pool.query("INSERT INTO orgs(name) VALUES('Existing personal organization') RETURNING id")).rows[0].id;
    await pool.query("INSERT INTO memberships(org_id,user_id,role) VALUES($1,$2,'owner')",[personal,ids.userId]);
    expect(await provisionWorkspace("team-user","team@example.test","Team user")).toEqual({userId:ids.userId,orgId:personal});
    expect((await pool.query("SELECT count(*)::int n FROM orgs")).rows[0].n).toBe(2);
  });

  it("does not allow an unrelated organization or workspace through a forged selection", async () => {
    const ids=await teamUser();
    expect(await workspaceFor(ids.userId,ids.orgId,randomUUID(),undefined,"",true)).toBeNull();
  });

  async function pendingInvite() {
    const owner = await provisionWorkspace("owner", "owner@example.test", "Inviting team");
    await pool.query("UPDATE orgs SET plan='enterprise',enterprise_seat_limit=10 WHERE id=$1", [owner.orgId]);
    const token = randomUUID();
    await pool.query("INSERT INTO invitations(org_id,email,role,token_hash,expires_at) VALUES($1,'invitee@example.test','admin',$2,now()+interval '1 day')", [owner.orgId,createHash("sha256").update(token).digest("hex")]);
    mock.currentUser.mockResolvedValue({id:"invitee",firstName:"Invited",lastName:"Person",primaryEmailAddress:{emailAddress:"invitee@example.test"}});
    const form = new FormData();
    form.set("token",token);
    return { orgId: owner.orgId, form };
  }

  it.each(["webhook first", "acceptance first"])("joins only the invited organization with %s", async order => {
    const { orgId, form } = await pendingInvite();
    if (order === "webhook first") {
      for (let i=0;i<3;i++) expect(await provisionWorkspace("invitee"," INVITEE@EXAMPLE.TEST ","Invited Person")).toMatchObject({orgId:null});
      await expect(requireWorkspace()).rejects.toThrow("redirect:/organization-access");
      expect((await pool.query("SELECT count(*)::int n FROM memberships")).rows[0].n).toBe(1);
      expect((await pool.query("SELECT accepted_at FROM invitations")).rows[0].accepted_at).toBeNull();
    }
    await expect(acceptInviteAction(null,form)).rejects.toThrow("redirect:/dashboard");
    expect(mock.cookieValues.get("gma_org")).toBe(orgId);
    expect(await provisionWorkspace("invitee","invitee@example.test","Invited Person")).toMatchObject({orgId});
    expect(await requireWorkspace()).toMatchObject({orgId,role:"admin",plan:"enterprise",permission:"write"});
    expect((await pool.query("SELECT count(*)::int n FROM orgs")).rows[0].n).toBe(1);
    expect((await pool.query("SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE u.clerk_user_id='invitee'")).rows).toEqual([{role:"admin"}]);
    expect((await pool.query("SELECT accepted_at FROM invitations")).rows[0].accepted_at).not.toBeNull();
    expect(await acceptInviteAction(null,form)).toMatchObject({ok:false,error:expect.stringContaining("already been used")});
    expect((await pool.query("SELECT count(*)::int n FROM orgs")).rows[0].n).toBe(1);
  });

  it.each(["expired", "revoked", "wrong email"])("rejects an invitation with %s without creating a personal organization", async reason => {
    const { orgId, form } = await pendingInvite();
    if (reason === "expired") await pool.query("UPDATE invitations SET expires_at=now()-interval '1 day'");
    if (reason === "revoked") await pool.query("UPDATE invitations SET revoked_at=now()");
    if (reason === "wrong email") mock.currentUser.mockResolvedValue({id:"invitee",primaryEmailAddress:{emailAddress:"someone-else@example.test"}});
    expect(await acceptInviteAction(null,form)).toMatchObject({ok:false,error:expect.any(String)});
    expect((await pool.query("SELECT count(*)::int n FROM orgs")).rows[0].n).toBe(1);
    expect((await pool.query("SELECT count(*)::int n FROM memberships")).rows[0].n).toBe(1);
    expect((await pool.query("SELECT accepted_at FROM invitations")).rows[0].accepted_at).toBeNull();
  });

  it("accepts an invitation whatever the stored plan and seat limit", async () => {
    const { orgId, form } = await pendingInvite();
    await pool.query("UPDATE orgs SET plan='free',enterprise_seat_limit=1 WHERE id=$1",[orgId]);
    await expect(acceptInviteAction(null,form)).rejects.toThrow("redirect:/dashboard");
    expect((await pool.query("SELECT count(*)::int n FROM memberships WHERE org_id=$1",[orgId])).rows[0].n).toBe(2);
    expect((await pool.query("SELECT accepted_at FROM invitations")).rows[0].accepted_at).not.toBeNull();
  });

  it.each(["expired", "revoked", "accepted", "another address"])("does not reserve standalone onboarding for an invitation that is %s", async status => {
    await pendingInvite();
    if (status === "expired") await pool.query("UPDATE invitations SET expires_at=now()-interval '1 day'");
    if (status === "revoked") await pool.query("UPDATE invitations SET revoked_at=now()");
    if (status === "accepted") await pool.query("UPDATE invitations SET accepted_at=now()");
    if (status === "another address") await pool.query("UPDATE invitations SET email='someone-else@example.test'");
    expect((await provisionWorkspace("invitee","invitee@example.test","Invited Person")).orgId).not.toBeNull();
    expect((await pool.query("SELECT count(*)::int n FROM orgs")).rows[0].n).toBe(2);
  });

  it("requires authentication before provisioning an invitation recipient", async () => {
    const { form } = await pendingInvite();
    mock.currentUser.mockResolvedValue(null);
    expect(await acceptInviteAction(null,form)).toMatchObject({ok:false,error:expect.stringContaining("Sign in again")});
    expect((await pool.query("SELECT count(*)::int n FROM users")).rows[0].n).toBe(1);
  });
});

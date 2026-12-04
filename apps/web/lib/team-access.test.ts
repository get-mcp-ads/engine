import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("./workspace-db", () => ({ workspaceSql: vi.fn() }));
import { parseInviteEmails, workspaceGrantsSchema } from "./team-access";
it("normalizes and deduplicates batch separators", () =>
  expect(
    parseInviteEmails(
      " A@Example.com, b@example.com;\nc@example.com A@example.com",
    ),
  ).toEqual(["a@example.com", "b@example.com", "c@example.com"]));
it("rejects invalid and oversized batches", () => {
  expect(() => parseInviteEmails("good@example.com wrong")).toThrow();
  expect(() =>
    parseInviteEmails(
      Array.from({ length: 51 }, (_, i) => `${i}@example.com`).join(","),
    ),
  ).toThrow();
  expect(() => parseInviteEmails(" ")).toThrow();
});
it("rejects duplicate workspaces", () => {
  const id = randomUUID();
  expect(() =>
    workspaceGrantsSchema.parse([
      { workspaceId: id, permission: "read" },
      { workspaceId: id, permission: "write" },
    ]),
  ).toThrow();
});
const url = process.env.DATABASE_URL_TEST;
describe.skipIf(
  !url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname),
)("Team access transactions", () => {
  const pool = new Pool({ connectionString: url });
  const org = randomUUID(),
    foreign = randomUUID(),
    owner = randomUUID(),
    member = randomUUID(),
    admin = randomUUID(),
    other = randomUUID(),
    workspace = randomUUID();
  const grants = [
    { workspaceId: org, permission: "read" },
    { workspaceId: workspace, permission: "write" },
  ];
  const change = (
    actor: string,
    target: string,
    role: string,
    expected: string,
    g: unknown = null,
  ) =>
    pool.query("SELECT team_change_member($1,$2,$3,$4,$5,$6)", [
      org,
      actor,
      target,
      role,
      expected,
      g === null ? null : JSON.stringify(g),
    ]);
  beforeAll(async () => {
    await pool.query(
      "INSERT INTO orgs(id,name,plan) VALUES($1,'Team test','enterprise'),($2,'Foreign','enterprise')",
      [org, foreign],
    );
    for (const id of [owner, member, admin, other])
      await pool.query(
        "INSERT INTO users(id,clerk_user_id,email) VALUES($1,$2,$3)",
        [id, `team_${id}`, `${id}@example.com`],
      );
    await pool.query(
      "INSERT INTO memberships(org_id,user_id,role) VALUES($1,$2,'owner'),($1,$3,'member'),($1,$4,'admin')",
      [org, owner, member, admin],
    );
    await pool.query(
      "INSERT INTO workspaces(id,org_id,name) VALUES($1,$2,'Client B')",
      [workspace, org],
    );
  });
  afterAll(async () => {
    await pool.query("DELETE FROM orgs WHERE id IN ($1,$2)", [org, foreign]);
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [
      [owner, member, admin, other],
    ]);
    await pool.end();
  });
  it("saves multiple scopes and permissions", async () => {
    await change(owner, member, "member", "member", grants);
    expect(
      (
        await pool.query(
          "SELECT * FROM workspace_memberships WHERE org_id=$1 AND user_id=$2",
          [org, member],
        )
      ).rows,
    ).toHaveLength(2);
  });
  it("rolls back foreign workspace grants", async () => {
    await expect(
      change(owner, member, "member", "member", [
        { workspaceId: foreign, permission: "write" },
      ]),
    ).rejects.toThrow();
    expect(
      (
        await pool.query(
          "SELECT * FROM workspace_memberships WHERE user_id=$1 AND org_id=$2",
          [member, org],
        )
      ).rows,
    ).toHaveLength(2);
  });
  it("rejects escalation, self changes and stale roles", async () => {
    await expect(change(admin, member, "owner", "member")).rejects.toThrow();
    await expect(change(member, admin, "member", "admin")).rejects.toThrow();
    await expect(change(owner, owner, "member", "owner")).rejects.toThrow();
    await expect(change(owner, member, "admin", "admin")).rejects.toThrow();
  });
  it("promotes and demotes with chosen scopes", async () => {
    await change(owner, member, "admin", "member");
    await change(owner, member, "member", "admin", [grants[1]]);
    expect(
      (
        await pool.query(
          "SELECT workspace_id FROM workspace_memberships WHERE org_id=$1 AND user_id=$2",
          [org, member],
        )
      ).rows,
    ).toEqual([{ workspace_id: workspace }]);
  });
  it("accepts the exact invitation scopes once", async () => {
    await pool.query(
      "SELECT team_create_invitation($1,$2,$3,'member',$4,now()+interval '1 day',$5)",
      [org, owner, `${other}@example.com`, other, JSON.stringify(grants)],
    );
    await pool.query("SELECT team_accept_invitation($1,$2,$3,15)", [
      other,
      other,
      `${other}@example.com`,
    ]);
    expect(
      (
        await pool.query(
          "SELECT * FROM workspace_memberships WHERE org_id=$1 AND user_id=$2",
          [org, other],
        )
      ).rows,
    ).toHaveLength(2);
    await expect(
      pool.query("SELECT team_accept_invitation($1,$2,$3,15)", [
        other,
        other,
        `${other}@example.com`,
      ]),
    ).rejects.toThrow();
  });
  it("transfers the unique owner and audits both people", async () => {
    await change(owner, member, "owner", "member");
    const rows = (
      await pool.query("SELECT user_id,role FROM memberships WHERE org_id=$1", [
        org,
      ])
    ).rows;
    expect(rows.filter((r) => r.role === "owner")).toEqual([
      { user_id: member, role: "owner" },
    ]);
    expect(rows.find((r) => r.user_id === owner).role).toBe("admin");
    expect(
      (
        await pool.query(
          "SELECT after_state FROM audit_events WHERE org_id=$1 AND action='organization.ownership_transferred'",
          [org],
        )
      ).rows[0].after_state.previous_owner,
    ).toBe(owner);
    await expect(change(owner, admin, "owner", "admin")).rejects.toThrow();
  });
  it("accepts simultaneous invitations without a seat limit", async () => {
    await pool.query("UPDATE orgs SET plan='team',extra_seats=0 WHERE id=$1", [
      org,
    ]);
    const results = await Promise.allSettled(
      ["first", "second"].map((email) =>
        pool.query(
          "SELECT team_create_invitation($1,$2,$3,'member',$4,now()+interval '1 day',$5)",
          [
            org,
            member,
            `${email}@example.com`,
            randomUUID(),
            JSON.stringify([grants[0]]),
          ],
        ),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
  });
});

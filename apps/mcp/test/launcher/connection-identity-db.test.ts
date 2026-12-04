import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { sqlClient } from "../sql-client";
import { cloudToken } from "../../src/launcher/cloud";
import { encryptToken } from "../../src/crypto";
const url = process.env.LAUNCHER_DATABASE_URL_TEST;
if (
  url &&
  !/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\w+_test$/.test(
    url,
  )
)
  throw new Error("Dedicated local test database required.");
const db = url ? sqlClient(url) : null,
  sql = db?.sql!,
  org = crypto.randomUUID(),
  otherOrg = crypto.randomUUID(),
  user = "identity-" + crypto.randomUUID();
const key = "c".repeat(64);
let encrypted: string;
describe.skipIf(!db)("source identity with actual PostgreSQL", () => {
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Identity tests','enterprise'),(${otherOrg},'Separate workspace','enterprise')`;
    encrypted = await encryptToken(
      JSON.stringify({
        access_token: "fixture",
        expires_at: Date.now() + 600000,
        namespace: "123",
      }),
      key,
    );
  });
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id=${org} OR id=${otherOrg}`;
    await db!.close();
  });
  const connect = async (
    account: string,
    label = "same@example.test",
    organization = org,
  ) => {
    const [row] =
      await sql`SELECT launcher_connect_account(${organization},${organization},'dropbox',${account},${label},${encrypted},'[]'::jsonb,${user}) AS id`;
    return row.id;
  };
  it("serializes concurrent callbacks into one durable connection", async () => {
    const ids = await Promise.all(
      Array.from({ length: 8 }, () => connect("dbid:first")),
    );
    expect(new Set(ids).size).toBe(1);
    const rows =
      await sql`SELECT id FROM launcher_connections WHERE org_id=${org} AND provider_account_id='dbid:first'`;
    expect(rows).toHaveLength(1);
  });
  it("reconnects the same provider identity even when its email changes", async () => {
    const first = await connect("dbid:first");
    expect(await connect("dbid:first", "renamed@example.test")).toBe(first);
  });
  it("does not combine distinct provider accounts or workspaces", async () => {
    const first = await connect("dbid:first");
    expect(await connect("dbid:second")).not.toBe(first);
    expect(await connect("dbid:first", "same@example.test", otherOrg)).not.toBe(
      first,
    );
  });
  it("resolves an old saved connection ID through its canonical account and scopes the lookup", async () => {
    const id = await connect("dbid:first");
    const [alias] =
      await sql`INSERT INTO launcher_connections(org_id,workspace_id,provider,label,encrypted_credentials,scopes,connected_by,canonical_connection_id) VALUES(${org},${org},'dropbox','old@example.test','','[]',${user},${id}) RETURNING id`;
    expect(
      await cloudToken(
        sql,
        { TOKEN_ENCRYPTION_KEY: key },
        { orgId: org },
        alias.id,
        "dropbox",
      ),
    ).toMatchObject({ token: "fixture", namespace: "123" });
    await expect(
      cloudToken(
        sql,
        { TOKEN_ENCRYPTION_KEY: key },
        { orgId: otherOrg },
        alias.id,
        "dropbox",
      ),
    ).rejects.toThrow("Connect the requested");
    await sql`UPDATE launcher_connections SET revoked_at=now() WHERE id=${id}`;
    await expect(
      cloudToken(
        sql,
        { TOKEN_ENCRYPTION_KEY: key },
        { orgId: org },
        alias.id,
        "dropbox",
      ),
    ).rejects.toThrow("Connect the requested");
    expect(await connect("dbid:first")).toBe(id);
  });
});

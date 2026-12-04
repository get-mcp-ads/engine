import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!local)("Alert delivery against PostgreSQL", () => {
  const pool = new Pool({ connectionString: url });
  const org = crypto.randomUUID(),
    user = crypto.randomUUID(),
    rule = crypto.randomUUID();
  beforeAll(async () => {
    await pool.query(
      "INSERT INTO orgs(id,name,plan) VALUES($1,'Delivery test','enterprise')",
      [org],
    );
    await pool.query(
      "INSERT INTO users(id,clerk_user_id,email) VALUES($1,$2,'delivery@example.test')",
      [user, `delivery_${user}`],
    );
    await pool.query(
      "INSERT INTO alert_rules(id,org_id,workspace_id,user_id,config,state) VALUES($1,$2,$2,$3,'{\"account_id\":\"act_1\"}','archived')",
      [rule, org, user],
    );
  });
  afterAll(async () => {
    await pool.query("DELETE FROM orgs WHERE id=$1", [org]);
    await pool.query("DELETE FROM users WHERE id=$1", [user]);
    await pool.end();
  });
  async function fixture(provider: string | null = crypto.randomUUID()) {
    const run = crypto.randomUUID(),
      id = crypto.randomUUID();
    await pool.query(
      "INSERT INTO alert_runs(id,rule_id,revision,scheduled_at,state) VALUES($1,$2,1,clock_timestamp(),'completed')",
      [run, rule],
    );
    await pool.query(
      "INSERT INTO alert_incidents(id,rule_id,run_id,kind,evidence,email_state,provider_id) VALUES($1,$2,$3,'triggered','{}','accepted',$4)",
      [id, rule, run, provider],
    );
    return { id, provider: provider || crypto.randomUUID() };
  }
  async function record(
    f: { id: string; provider: string },
    state = "delivered",
    time = "2026-09-20T19:38:15Z",
    event = crypto.randomUUID(),
    tag: string | null = null,
    reason: string | null = null,
  ) {
    return (
      await pool.query(
        "SELECT record_alert_email_delivery($1,$2,$3,$4,$5,$6) AS result",
        [event, f.provider, tag, state, time, reason],
      )
    ).rows[0].result;
  }
  async function incident(id: string) {
    return (await pool.query("SELECT * FROM alert_incidents WHERE id=$1", [id]))
      .rows[0];
  }
  it("records archived-rule delivery and deduplicates simultaneous retries with one audit event", async () => {
    const f = await fixture(),
      event = crypto.randomUUID();
    expect(
      (
        await Promise.all([
          record(f, "delivered", undefined, event),
          record(f, "delivered", undefined, event),
        ])
      ).sort(),
    ).toEqual(["duplicate", "updated"]);
    expect(await incident(f.id)).toMatchObject({
      delivery_state: "delivered",
      email_state: "accepted",
    });
    const audits = await pool.query(
      "SELECT count(*)::int AS n FROM audit_events WHERE after_state->>'incident_id'=$1",
      [f.id],
    );
    expect(audits.rows[0].n).toBe(1);
  });
  it("correlates events arriving before the provider receipt and accepts later untagged events", async () => {
    const f = await fixture(null);
    await pool.query(
      "UPDATE alert_incidents SET email_state='sending' WHERE id=$1",
      [f.id],
    );
    expect(await record(f, "delayed", undefined, undefined, f.id)).toBe(
      "updated",
    );
    expect(await incident(f.id)).toMatchObject({
      provider_id: f.provider,
      delivery_state: "delayed",
      email_state: "sending",
    });
    expect(await record(f, "delivered")).toBe("updated");
  });
  it("ignores other emails and refuses a mismatched incident tag or provider ID", async () => {
    const a = await fixture(),
      b = await fixture();
    expect(await record(a, "delivered", undefined, undefined, b.id)).toBe(
      "ignored",
    );
    expect(
      await record(
        { ...a, provider: crypto.randomUUID() },
        "delivered",
        undefined,
        undefined,
        a.id,
      ),
    ).toBe("ignored");
    expect(
      await record({ id: crypto.randomUUID(), provider: crypto.randomUUID() }),
    ).toBe("ignored");
    expect((await incident(a.id)).delivery_state).toBeNull();
  });
  it("handles late and reordered events without downgrading delivery or hiding a rejection", async () => {
    const f = await fixture();
    await record(f, "delivered");
    expect(await record(f, "delayed", "2026-09-20T20:00:00Z")).toBe("recorded");
    await record(
      f,
      "bounced",
      "2026-09-20T20:01:00Z",
      undefined,
      null,
      "Mailbox rejected",
    );
    expect(await record(f, "delivered", "2026-09-20T20:02:00Z")).toBe(
      "recorded",
    );
    expect(await record(f, "failed", "2026-09-20T19:00:00Z")).toBe("recorded");
    expect(await incident(f.id)).toMatchObject({
      delivery_state: "bounced",
      delivery_error: "Mailbox rejected",
    });
    await record(f, "complained", "2026-09-20T20:03:00Z");
    expect((await incident(f.id)).delivery_state).toBe("complained");
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM alert_email_events WHERE incident_id=$1",
          [f.id],
        )
      ).rows[0].n,
    ).toBe(6);
  });
});

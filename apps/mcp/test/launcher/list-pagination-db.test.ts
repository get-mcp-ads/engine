import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sqlClient } from "../sql-client";
import { launchStore, hashPlan, LAUNCH_PAGE, type ListedLaunch, type LaunchStore } from "../../src/launcher/store";
import { launchView } from "../../src/launcher/engine";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { metaPlan, tiktokPlan, memoryStore } from "./fixtures";
import type { Sql } from "../../src/db";
import type { BoundAccount, Env } from "../../src/types";

const url = process.env.LAUNCHER_DATABASE_URL_TEST;
if (url && !/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\w+_test$/.test(url)) throw new Error("Launcher database acceptance requires the dedicated local test database.");
const client = url ? sqlClient(url) : null, sql = client?.sql as unknown as Sql;
const owner: BoundAccount = { orgId: crypto.randomUUID(), clerkUserId: "launcher-list-test", plan: "enterprise", dev: true, orgCreatedAt: "2026-01-01" };
const TOTAL = 120;

async function pages(store: LaunchStore, query: { status?: ListedLaunch["status"]; platform?: string } = {}, between?: (page: number) => Promise<void>) {
  const seen: ListedLaunch[][] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await store.list({ ...query, ...(cursor ? { cursor } : {}) });
    seen.push(result.launches);
    if (!result.nextCursor) return seen;
    cursor = result.nextCursor;
    await between?.(page);
  }
  throw new Error("Pagination never ended.");
}

describe.skipIf(!client)("list_campaign_launches pagination on PostgreSQL", () => {
  const ids: string[] = [], tiktok = new Set<string>();
  const changed = { cancelled: "", revised: "", attention: "", added: "" };
  const store = () => launchStore(sql, owner);
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES (${owner.orgId},'Disposable Launcher list tests','enterprise')`;
    const [user] = await sql`INSERT INTO users(clerk_user_id) VALUES (${owner.clerkUserId}) ON CONFLICT(clerk_user_id) DO UPDATE SET clerk_user_id=EXCLUDED.clerk_user_id RETURNING id`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${owner.orgId},${user.id},'owner')`;
    for (let i = 0; i < TOTAL; i++) {
      const plan = i % 40 === 7 ? tiktokPlan() : metaPlan();
      plan.title = `Launch ${i}`;
      const { id } = await store().create(crypto.randomUUID(), await hashPlan(plan), plan);
      ids.push(id);
      if (i % 40 === 7) tiktok.add(id);
    }
    const order = ids.map((id, i) => ({ id, rank: Math.floor(i / 3) }));
    for (const { id, rank } of order) await sql`UPDATE campaign_launches SET created_at='2026-10-01T00:00:00Z'::timestamptz + ${rank} * interval '1 microsecond' WHERE id=${id}`;
  });
  afterAll(async () => { await sql`DELETE FROM orgs WHERE id=${owner.orgId}`; await sql`DELETE FROM users WHERE clerk_user_id=${owner.clerkUserId}`; await client!.close(); });

  const expected = async () => (await sql`SELECT id FROM campaign_launches WHERE org_id=${owner.orgId} ORDER BY created_at DESC, id DESC`).map(r => String(r.id));

  it("pages through more than 50 launches without duplicate or gap while launches change between pages", async () => {
    const before = await expected();
    expect(before).toHaveLength(TOTAL);
    const metaAt = (position: number) => before.slice(position).find(id => !tiktok.has(id))!;
    const served = await pages(store(), {}, async page => {
      if (page !== 0) return;
      Object.assign(changed, { cancelled: metaAt(10), revised: metaAt(60), attention: metaAt(110) });
      await sql`UPDATE campaign_launches SET cancelled_at=now(), updated_at=now() WHERE id=${changed.cancelled}`;
      const draft = await store().read(changed.revised);
      await store().revise(draft, { ...draft.plan, title: "Revised between pages" });
      const approved = await store().approve(await store().read(changed.attention));
      expect(await store().claim(approved, "meta/campaign", "attempt")).toBe(true);
      await store().finish(approved, "meta/campaign", "attempt", { status: "blocked", error: "Refused by the provider." });
      const plan = metaPlan(); plan.title = "Created between pages";
      changed.added = (await store().create(crypto.randomUUID(), await hashPlan(plan), plan)).id;
    });
    expect(served.map(p => p.length)).toEqual([LAUNCH_PAGE, LAUNCH_PAGE, TOTAL - 2 * LAUNCH_PAGE]);
    const listed = served.flat().map(l => l.id);
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed).toEqual(before);
    expect(listed).not.toContain(changed.added);
    expect(served[1].find(l => l.id === changed.revised)).toMatchObject({ title: "Revised between pages", revision: 2, status: "draft" });
    expect(served[2].find(l => l.id === changed.attention)).toMatchObject({ status: "needs_attention", platforms: ["meta_ads"] });
    expect((await store().list()).launches[0].id).toBe(changed.added);
  });

  it("reports the status open_campaign_launch shows, without reading plans or receipts", async () => {
    const launches = (await pages(store())).flat();
    expect(launches).toHaveLength(TOTAL + 1);
    for (const launch of launches) expect(launch.status, launch.id).toBe(launchView(await store().read(launch.id)).status);
    expect(launches.find(l => l.id === changed.cancelled)?.status).toBe("cancelled");
  });

  it("filters by status and platform across pages", async () => {
    const all = await expected();
    expect((await pages(store(), { status: "needs_attention" })).flat().map(l => l.id)).toEqual([changed.attention]);
    expect((await pages(store(), { status: "cancelled" })).flat().map(l => l.id)).toEqual([changed.cancelled]);
    const drafts = await pages(store(), { status: "draft" });
    expect(drafts[0]).toHaveLength(LAUNCH_PAGE);
    const draftIds = drafts.flat().map(l => l.id);
    expect(draftIds).toHaveLength(TOTAL + 1 - 2);
    expect(draftIds).toEqual(all.filter(id => draftIds.includes(id)));
    const onTikTok = (await pages(store(), { platform: "tiktok_ads" })).flat();
    expect(onTikTok.map(l => l.id)).toEqual(all.filter(id => tiktok.has(id)));
    expect(onTikTok.map(l => l.title).sort()).toEqual(["Launch 47", "Launch 7", "Launch 87"]);
    expect(onTikTok.every(l => l.platforms.includes("tiktok_ads"))).toBe(true);
    expect((await pages(store(), { platform: "meta_ads" })).flat()).toHaveLength(TOTAL + 1 - 3);
    expect((await pages(store(), { platform: "google_ads" })).flat()).toEqual([]);
  });

  it("refuses a cursor it did not issue", async () => {
    await expect(store().list({ cursor: "not-a-cursor" })).rejects.toThrow("Invalid cursor");
    await expect(store().list({ cursor: btoa("2026-10-01T00:00:00.000Z|x") })).rejects.toThrow("Invalid cursor");
  });
});

describe("list_campaign_launches response", () => {
  const env = {} as Env;
  const deps = async (page: Awaited<ReturnType<LaunchStore["list"]>>, calls: unknown[]) => {
    const { store } = await memoryStore(metaPlan());
    return { store: { ...store, list: async (query?: unknown) => { calls.push(query); return page; } }, account: owner, env, accessible: async () => {}, call: async () => ({ content: [] }) };
  };

  it("says when another page exists and how to ask for it", async () => {
    const calls: unknown[] = [];
    const result = await launcherWorkspace("list_campaign_launches", { cursor: "abc", status: "needs_attention" }, await deps({ launches: [], nextCursor: "next" }, calls));
    expect(calls).toEqual([{ cursor: "abc", status: "needs_attention" }]);
    expect(result).toEqual({ launches: [], hasMore: true, nextCursor: "next", next: "More launches may match: call list_campaign_launches again with cursor set to nextCursor and the same filters." });
    const last = await launcherWorkspace("list_campaign_launches", {}, await deps({ launches: [], nextCursor: null }, []));
    expect(last).toEqual({ launches: [], hasMore: false, nextCursor: null });
  });

  it("rejects unknown filters", async () => {
    await expect(launcherWorkspace("list_campaign_launches", { status: "stuck" }, await deps({ launches: [], nextCursor: null }, []))).rejects.toThrow();
    await expect(launcherWorkspace("list_campaign_launches", { limit: 500 }, await deps({ launches: [], nextCursor: null }, []))).rejects.toThrow();
  });
});

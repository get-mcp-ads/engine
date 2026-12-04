import { describe, expect, it } from "vitest";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { assembleView, summarizeLaunch } from "../../src/media-plan/tools";
import type { PlanMedia } from "../../src/media-plan/media";
import type { PlanDocument } from "../../src/media-plan/document";
import type { PlanRow, VersionRow } from "../../src/media-plan/store";
import { multisources } from "./multisources";

const PLAN = "0f6b2b7a-fcac-4285-aa7e-1c742e3630ea";
const row: PlanRow = { id: PLAN, name: "Get MCP Ads Launch Q2 2027", kind: "period", current_version: 1, draft_version: null, revision: 4, period_start: "2027-04-05", period_end: "2027-06-27", created_by: "user_demo", created_at: "2026-11-01T01:12:12.000Z", updated_at: "2026-11-01T01:26:26.000Z" };
const version = (doc: PlanDocument): VersionRow => ({ plan_id: PLAN, version: 1, state: "validated", document: doc, source: { kind: "xlsx", file_name: "media-plan-demo-q2-2027.xlsx", importedAt: "2026-11-01T01:12:12.000Z" }, hash: null, created_by: "user_demo", created_at: "2026-11-01T01:12:12.000Z", validated_by: null, validated_at: null });
const workspace = (doc: PlanDocument) => doc.accounts.map(a => ({ platform: a.platform, accountId: a.accountId!, accountName: a.accountName, currency: "EUR" }));

function created(doc: PlanDocument) {
  const { facts, accounts } = multisources("t2");
  const c = compose(doc, translate(doc, facts).campaigns, accounts, { planId: PLAN, version: 1, name: row.name });
  return c.proposals.map((p, i) => summarizeLaunch({ id: `c537bc4d-a241-4ed1-b6d0-a0202e647f2${i}`, revision: 1, approvalHash: "6cf4c662450755fd3a44cdb6cee53d7141597aec2c5da34ffcff21a4b8e4aa1c", title: p.plan.title, status: "created_paused", approvedAt: "2026-11-01T01:33:44.000Z", needsContinuation: false,
    targets: p.plan.targets.map(t => ({ id: t.id, platform: t.platform, steps: t.steps.map(s => ({ ...s, status: "succeeded" })) })), contract: { budgets: [] } }, p.lineIds, p.stepLines));
}

describe("the T2 2027 plan as the card and the assistant read it", () => {
  it("counts the ads the platforms receive: the Demand Gen line's two image rows are one ad", () => {
    const { doc } = multisources("t2");
    const v = assembleView(row, version(doc), workspace(doc), []);
    expect(v.summary.counts.lines).toBe(13);
    expect(v.summary.counts.ads).toBe(14);
    expect(v.summary.platforms.find(p => p.platform === "google_ads")!.ads).toBe(2);
    expect(v.summary.platforms.reduce((n, p) => n + p.ads, 0)).toBe(14);
  });

  it("says everything is created once every line is, never that blocked lines remain", () => {
    const { doc } = multisources("t2");
    const v = assembleView(row, version(doc), workspace(doc), created(doc));
    expect(v.lines.every(l => l.state === "launched")).toBe(true);
    expect(v.nextAction).toBe("Every line is created paused at its platform: 13 campaign(s), 13 ad set(s), 14 ad(s). Nothing is left to prepare; activation is a separate request of the person.");
    expect(assembleView(row, version(doc), workspace(doc), created(doc), { lineIds: ["t-gads-dg"] }).nextAction).toBe(v.nextAction);
  });

  it("asks to wait for the files while some lines are ready, so the plan launches in one approval", () => {
    const { doc } = multisources("t2");
    const hero = doc.creatives.find(c => c.id === "cr-hero-9x16-fr")!;
    delete hero.files;
    const media: PlanMedia = { state: "copying", total: 1, ready: 0, copying: 1, failed: 0, needsAction: 0, expiresAt: null,
      files: [{ creativeId: hero.id, creative: hero.name, name: null, provider: "frameio", link: (hero.source as { url: string }).url, state: "copying" }] };
    const v = assembleView(row, version(doc), workspace(doc), [], { media });
    const waiting = v.lines.filter(l => l.reasons.some(r => r.code === "MEDIA_COPYING"));
    expect(waiting.length).toBeGreaterThan(0);
    expect(v.nextAction).toBe(`The server is copying 1 file(s) from the plan's links; their lines become ready by themselves and the card refreshes. Do not import or bind these files yourself. ${13 - waiting.length} line(s) are ready and ${waiting.length} wait for their files: the card prepares the whole plan in one approval once they are copied. Do not offer to launch the ready lines alone unless the person asks.`);
  });
});

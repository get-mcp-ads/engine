import { describe, expect, it, vi } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { buildCopies, readCopies } from "../../src/media-plan/copies";
import { translate } from "../../src/media-plan/translate";
import type { PlanDocument } from "../../src/media-plan/document";
import { multisources } from "./multisources";

const output = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
function meta() {
  return vi.fn(async (name: string, args: Record<string, any>) => {
    switch (name) {
      case "meta_get_campaigns": return output({ data: [{ id: "200", name: "Summer sale" }, { id: "210", name: "Leads" }] });
      case "meta_get_account_details": return output({ id: "act_990000000000001", currency: "EUR" });
      case "meta_get_adsets": return output({ data: args.campaignId === "200" ? [{ id: "300", name: "FR broad" }, { id: "301", name: "FR retargeting" }] : [{ id: "310", name: "Leads FR" }] });
      case "meta_get_ads": return output({ data: args.adSetId === "300" ? [{ id: "500", name: "Video A", creative: { object_story_spec: { video_data: {} } } }] : args.adSetId === "301" ? [{ id: "501", name: "Image B", creative: { object_story_spec: { link_data: {} } } }, { id: "502", name: "Image C", creative: { object_story_spec: { link_data: {} } } }] : [{ id: "510", name: "Lead ad" }] });
    }
    throw new Error(`unexpected ${name}`);
  });
}
function plan(edit?: (doc: PlanDocument) => void) {
  const { doc, facts, accounts } = multisources("t1");
  const line = (id: string) => doc.lines.find(l => l.id === id)!;
  line("t-meta-awa").copyOf = { level: "campaign", campaignId: "200", includeAds: true };
  line("t-meta-awa").creativeIds = [];
  line("t-meta-tra").copyOf = { level: "adset", campaignId: "200", adSetIds: ["301"], includeAds: true };
  line("t-meta-lead").copyOf = { level: "ad", campaignId: "210", adSetIds: ["310"], adIds: ["510"], includeAds: true };
  edit?.(doc);
  return { doc, facts, accounts };
}
const metaOnly = (doc: PlanDocument, facts: any, accounts: any, copies?: Map<string, any>) =>
  compose(doc, translate(doc, facts).campaigns.filter(c => c.platform === "meta_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000003", version: 1, name: doc.frame.name, ...(copies ? { copies } : {}) });

describe("copies from a media plan", () => {
  it("reads each copy's source at import and counts what it creates, so the card never calls the platform", async () => {
    const { doc } = plan();
    const call = meta();
    await readCopies(call, doc, "2026-11-01T03:00:00.000Z");
    const found = (id: string) => doc.lines.find(l => l.id === id)!.copyOf!.found;
    expect(found("t-meta-awa")).toMatchObject({ campaigns: 1, adSets: 2, ads: 3 });
    expect(found("t-meta-tra")).toMatchObject({ campaigns: 0, adSets: 1, ads: 2 });
    expect(found("t-meta-lead")).toMatchObject({ campaigns: 0, adSets: 0, ads: 1 });
    const n = call.mock.calls.length;
    await readCopies(call, doc);
    expect(call.mock.calls.length).toBe(n);
  });

  it("shows the copies' counts before preparing, without their steps", async () => {
    const { doc, facts, accounts } = plan();
    await readCopies(meta(), doc);
    const c = metaOnly(doc, facts, accounts);
    expect(c.blocked).toEqual([]);
    expect(c.proposals.reduce((n, p) => n + p.adSets, 0)).toBe(4);
    expect(c.proposals.reduce((n, p) => n + p.ads, 0)).toBe(3 + 2 + 2 + 1 + 1);
  });

  it("prepares each copy with the plan's names, dates and budget, inside the plan's own campaign and ad set", async () => {
    const { doc, facts, accounts } = plan();
    await readCopies(meta(), doc);
    const t = translate(doc, facts);
    const copies = await buildCopies(meta(), doc, t.campaigns);
    const c = metaOnly(doc, facts, accounts, copies);
    expect(c.blocked).toEqual([]);
    for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
    const targets = c.proposals.flatMap(p => p.plan.targets), steps = targets.flatMap(x => x.steps);
    const awa = t.campaigns.find(x => x.lineIds.includes("t-meta-awa"))!, tra = t.campaigns.find(x => x.lineIds.includes("t-meta-tra"))!;
    const whole = targets.find(x => x.steps.some(s => s.tool === "meta_copy_campaign"))!;
    expect(whole.steps.find(s => s.tool === "meta_rename_campaign")!.arguments.name).toBe(awa.campaignName);
    expect(whole.steps.filter(s => s.tool === "meta_duplicate_adset").map(s => s.arguments.startTime)).toEqual([awa.adSets[0].flight.startUtc, awa.adSets[0].flight.startUtc]);
    const own = targets.find(x => x.steps.some(s => s.tool === "meta_create_campaign" && s.arguments.name === tra.campaignName))!.steps;
    const copy = own.find(s => s.tool === "meta_duplicate_adset" && s.arguments.adSetId === "301")!;
    const created = own.find(s => s.tool === "meta_create_campaign" && s.arguments.name === tra.campaignName)!;
    expect(copy.arguments.campaignId).toEqual({ $ref: `${created.id}#/result/id`, sample: "1" });
    expect(steps.find(s => s.tool === "meta_rename_adset" && JSON.stringify(s.arguments).includes(copy.id))!.arguments.name).toBe(tra.adSets[0].name);
    expect(steps.some(s => s.tool === "meta_update_adset_budget" && JSON.stringify(s.arguments).includes(copy.id))).toBe(true);
    expect(steps.filter(s => s.tool === "meta_create_ad" && JSON.stringify(s.arguments.adSetId).includes(copy.id))).toHaveLength(2);
    const leadSet = steps.find(s => s.tool === "meta_create_adset" && s.arguments.name === t.campaigns.find(x => x.lineIds.includes("t-meta-lead"))!.adSets[0].name)!;
    expect(steps.find(s => s.tool === "meta_copy_ad" && s.arguments.adId === "510")!.arguments.adSetId).toEqual({ $ref: `${leadSet.id}#/result/id`, sample: "1" });
    const lines = Object.assign({}, ...c.proposals.map(p => p.stepLines));
    expect(Object.entries(lines).filter(([k]) => /x_/.test(k)).every(([, v]) => (v as string[]).length === 1)).toBe(true);
  });

  it("waits on a source that cannot be read, and refuses ad set and ad copies outside Meta, by name", async () => {
    const { doc, facts, accounts } = plan(d => { d.lines.find(l => l.id === "t-meta-awa")!.copyOf!.campaignId = "999"; });
    await readCopies(meta(), doc);
    expect(doc.lines.find(l => l.id === "t-meta-awa")!.copyOf!.issue!.reason).toContain("Campaign 999 is not in the selected Meta account");
    const c = metaOnly(doc, facts, accounts);
    expect(c.blocked.flatMap(b => b.issues.map(i => i.code))).toEqual(["COPY_SOURCE_UNREADABLE"]);
    const g = plan(d => { d.lines.find(l => l.id === "t-gads-dg")!.copyOf = { level: "adset", campaignId: "1", adSetIds: ["2"], includeAds: true }; });
    const gc = compose(g.doc, translate(g.doc, g.facts).campaigns.filter(x => x.platform === "google_ads"), g.accounts, { planId: "00000000-0000-4000-8000-000000000003", version: 1, name: "x" });
    expect(gc.blocked.flatMap(b => b.issues.map(i => i.code))).toContain("COPY_LEVEL_NOT_PREPARED");
  });
});

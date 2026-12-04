import { describe, expect, it } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { cellAmounts, cellChecks, expandCells } from "../../src/media-plan/cells";
import { compose } from "../../src/media-plan/compose";
import { documentSchema } from "../../src/media-plan/document";
import { summarize } from "../../src/media-plan/checks";
import { translate } from "../../src/media-plan/translate";
import { validatePlan } from "./accept";
import { demoDocument, DEMO_ACCOUNTS } from "./demo";

const FACTS = DEMO_ACCOUNTS.map(a => ({ accountRef: a.accountRef, accountId: a.accountId, currency: "EUR", timezone: "Europe/Paris" }));
type Doc = ReturnType<typeof demoDocument>;
function plan(edit: (doc: Doc) => void) {
  const doc = demoDocument();
  doc.lines = doc.lines.filter(l => l.platform === "meta_ads").slice(0, 1);
  doc.lines[0].budget = { ...doc.lines[0].budget, period: "flight", amount: 1000.01, mode: "lifetime" };
  edit(doc);
  return documentSchema.parse(doc);
}
const AB = { kind: "ab_test" as const, list: [{ id: "A", label: "UGC video", code: "CA", share: 0.6 }, { id: "B", label: "Studio video", code: "CB", share: 0.4 }] };

describe("test cells of a media plan line", () => {
  it("shares the line's budget between its cells to the cent", () => {
    expect(cellAmounts(1000.01, [0.6, 0.4])).toEqual([600, 400.01]);
    expect(cellAmounts(100, [1 / 3, 1 / 3, 1 / 3])).toEqual([33.33, 33.33, 33.34]);
  });
  it("runs each cell as its own campaign named by its cell, with the line's ads in every cell", () => {
    const doc = expandCells(plan(d => { d.lines[0].cells = { ...AB, split: "campaign" }; }));
    const [a, b] = doc.lines;
    expect(doc.lines.map(l => l.id)).toEqual([`${a.id.split("#")[0]}#A`, `${a.id.split("#")[0]}#B`]);
    expect(a.campaignKey).not.toBe(b.campaignKey);
    expect([a.budget.amount, b.budget.amount]).toEqual([600, 400.01]);
    const t = translate(doc, FACTS);
    expect(t.campaigns).toHaveLength(2);
    expect(t.campaigns[0].campaignName).toMatch(/_CA$/);
    expect(t.campaigns[1].campaignName).toMatch(/_CB$/);
    const ads = t.campaigns.map(c => c.adSets.flatMap(s => s.ads.map(x => x.creativeId)));
    expect(ads[0]).toEqual(ads[1]);
    expect(ads[0].length).toBeGreaterThan(0);
    const c = compose(doc, t.campaigns, DEMO_ACCOUNTS, { planId: "00000000-0000-4000-8000-000000000004", version: 1, name: doc.frame.name });
    expect(c.blocked).toEqual([]);
    for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
    expect(c.proposals.flatMap(p => p.lineIds).sort()).toEqual(doc.lines.map(l => l.id).sort());
  });
  it("runs ad set cells in the line's campaign, each named by its cell and with its own audience", () => {
    const base = plan(d => { d.lines[0].cells = { ...AB, split: "adset", list: [{ ...AB.list[0], share: undefined }, { ...AB.list[1], share: undefined, audienceIds: [] }] }; });
    const doc = expandCells(base);
    expect(new Set(doc.lines.map(l => l.campaignKey)).size).toBe(1);
    expect(doc.lines[1].audienceIds).toEqual([]);
    const t = translate(doc, FACTS);
    expect(t.campaigns).toHaveLength(1);
    expect(t.campaigns[0].adSets.map(s => s.name.split("_").pop())).toEqual(["CA", "CB"]);
    expect(t.campaigns[0].campaignName).not.toMatch(/_C[AB]$/);
  });
  it("counts the cells in the plan's total, and keeps the plan as written when it has none", () => {
    const doc = expandCells(plan(d => { d.lines[0].cells = { ...AB, split: "campaign" }; }));
    expect(summarize(doc, translate(doc, FACTS), FACTS).totals.planned).toBe(1000.01);
    const none = plan(() => {});
    expect(expandCells(none)).toBe(none);
  });
  it("blocks cells that cannot run as written", () => {
    const shares = plan(d => { d.lines[0].cells = { ...AB, split: "campaign", list: [{ ...AB.list[0], share: 0.5 }, AB.list[1]] }; });
    expect(cellChecks(shares).map(c => c.code)).toContain("CELLS_SHARES");
    const cbo = plan(d => { d.lines[0].budget.level = "campaign"; d.lines[0].cells = { ...AB, split: "adset" }; });
    expect(cellChecks(cbo).map(c => c.code)).toContain("CELLS_CAMPAIGN_BUDGET");
    const unknown = plan(d => { d.lines[0].cells = { ...AB, split: "campaign", list: [AB.list[0], { ...AB.list[1], creativeIds: ["nope"] }] }; });
    expect(cellChecks(unknown).map(c => c.code)).toContain("UNKNOWN_REFERENCE");
    expect(() => plan(d => { d.lines[0].cells = { ...AB, split: "campaign", list: [AB.list[0]] }; })).toThrow();
  });
});

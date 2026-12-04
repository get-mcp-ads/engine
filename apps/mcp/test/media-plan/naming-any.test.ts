import { describe, expect, it } from "vitest";
import { translate } from "../../src/media-plan/translate";
import { expandCells } from "../../src/media-plan/cells";
import { documentSchema } from "../../src/media-plan/document";
import { demoDocument, DEMO_ACCOUNTS } from "./demo";

const FACTS = DEMO_ACCOUNTS.map(a => ({ accountRef: a.accountRef, accountId: a.accountId, currency: "EUR", timezone: "Europe/Paris" }));
function names(naming: Record<string, unknown>, attributes: { line?: Record<string, string>; creative?: Record<string, string> } = {}) {
  const doc = demoDocument();
  doc.lines = doc.lines.filter(l => l.platform === "meta_ads").slice(0, 1);
  if (attributes.line) doc.lines[0].attributes = attributes.line;
  if (attributes.creative) doc.creatives.forEach(c => { c.attributes = attributes.creative; });
  doc.lines[0].cells = { kind: "ab_test", split: "campaign", list: [{ id: "A", label: "A", code: "CA" }, { id: "B", label: "B", code: "CB" }] } as never;
  doc.naming = { separator: "_", listSeparator: "+", case: "keep", asciiOnly: false, codes: {}, custom: {}, enforcement: "warn", ...naming } as never;
  const t = translate(expandCells(documentSchema.parse(doc)), FACTS);
  const s = t.campaigns[0].adSets[0];
  return { campaigns: t.campaigns.map(c => c.campaignName), adSet: s.name, ad: s.ads[0].name, issues: t.campaigns[0].issues.filter(i => i.code.startsWith("NAMING")) };
}
describe("any naming convention", () => {
  it("writes a client's own fields, read as attributes of the line and creative", () => {
    const r = names({ campaign: "LR_{country}_{operation}_{objectiveCode}_{start:YYMMDD}_{cell}", adSet: "{audienceCode}_{placementCode}_{segment}", ad: "{studio}_{creativeCode}_{ratio}", case: "upper", asciiOnly: true },
      { line: { operation: "Winter Sale", segment: "Women 25-44" }, creative: { studio: "Caf\u00e9 Studio UGC" } });
    expect(r.campaigns).toEqual(["LR_FR_WINTER-SALE_AWARENESS_270830_CA", "LR_FR_WINTER-SALE_AWARENESS_270830_CB"]);
    expect(r.adSet).toBe("BRD1865_AUTOMATIC_WOMEN-25-44");
    expect(r.ad).toBe("CAFE-STUDIO-UGC_RENT15_916");
    expect(r.issues).toEqual([]);
  });
  it("keeps a spaced separator, lower case and accents, and the cell code in the same form", () => {
    const r = names({ campaign: "{brand} | {market} | {operation}", adSet: "{market} | {language}", ad: "{creative}", separator: "|", case: "lower" }, { line: { operation: "Caf\u00e9 Week" } });
    expect(r.campaigns).toEqual(["halvane | fr | caf\u00e9-week | ca", "halvane | fr | caf\u00e9-week | cb"]);
  });
  it("writes the placeholder of a fixed-field convention and says which field has no value", () => {
    const r = names({ campaign: "{planCode}-{platformCode}-{missing}-{objectiveCode}", adSet: "{planCode}-{missing}", ad: "{creativeCode}-{missing}", separator: "-", placeholder: "x", case: "upper" });
    expect(r.campaigns[0]).toBe("FA27-METAADS-X-AWARENESS-CA");
    expect(r.issues.map(i => [i.code, i.blocking])).toEqual([["NAMING_UNRESOLVED", false]]);
    expect(r.issues[0].message).toMatch(/\{missing\}/);
  });
  it("blocks an empty name, and a field without value when the convention is enforced", () => {
    expect(names({ campaign: "{product}", adSet: "{gender}", ad: "{hook}" }).issues.map(i => [i.code, i.blocking])).toEqual([["NAMING_EMPTY", true], ["NAMING_UNRESOLVED", false]]);
    expect(names({ campaign: "{brandCode}_{season}", adSet: "{market}", ad: "{creativeCode}", enforcement: "block" }).issues.map(i => [i.code, i.blocking])).toEqual([["NAMING_UNRESOLVED", true]]);
    expect(names({ campaign: "{brandCode}_{creativeCode}", adSet: "{market}", ad: "{creativeCode}" }).issues.map(i => i.code)).toEqual(["NAMING_MISPLACED"]);
  });
});

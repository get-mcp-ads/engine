import { describe, expect, it, vi } from "vitest";
import { NAMING_SHEET_EXPORT_TOOL, NAMING_SHEET_OUTCOMES_TOOL, NAMING_SHEET_READ_TOOL, callNamingSheet, outcomeCells, readChanges } from "../src/naming-sheet";
import { gatewayCatalogue } from "../src/gateway";
import { featureFor } from "../src/tool-access";
import { DIRECTORY_DESCRIPTIONS } from "../src/directory-descriptions";

const WS = "11111111-1111-4111-8111-111111111111";
const REQUEST = "33333333-3333-4333-8333-333333333333";
const CONNECTION = "44444444-4444-4444-8444-444444444444";
const account = { orgId: WS, workspaceId: WS, clerkUserId: "user_1", plan: "team", orgCreatedAt: "2026-01-01", dev: false, permission: "write", workspaces: [{ id: WS, name: "Demo", permission: "write" }] } as any;
const CONVENTION = {
  campaign: "{market}_{platformCode}_{objectiveCode}_{universe}_{megafamily}_{free}", adSet: "{market}_{audienceCode}_{free}", ad: "{creativeCode}_{free}",
  separator: "_", codes: { platform: { meta_ads: "META", bing_ads: "M" }, objective: { sales: "Perf" } },
  fields: { universe: { values: ["Clothing", "Home"] }, megafamily: { dependsOn: "universe", valuesBy: { Clothing: ["Ready-To-Wear"], Home: ["Linen"] }, aliases: { ReadyToWear: "Ready-To-Wear" } }, free: { keepSeparator: true, optional: true } },
};
const meta = vi.fn(async (tool: string) => tool === "meta_get_insights" ? { data: [
  { campaign_id: "c1", campaign_name: "FR_META_Perf_Clothing_ReadyToWear", spend: "300" },
  { campaign_id: "c2", campaign_name: "Promo Xmas FR", spend: "120" },
  { campaign_id: "c3", campaign_name: "FR_META_Perf_Home_Linen", spend: "900" },
] } : { data: [] });

function data(answers: Record<string, unknown> = {}) {
  const sent: any[] = [];
  const namingSheet = vi.fn(async (input: any) => {
    sent.push(input);
    if (answers[input.mode]) return answers[input.mode];
    if (input.mode === "check") return { data: { connection: { id: CONNECTION, label: "Ada (ada@example.com)" } } };
    if (input.mode === "write") return { data: { connection: { id: CONNECTION, label: "Ada (ada@example.com)" }, sheet: { spreadsheet_id: "sheet_abcdefghijklmn", url: "https://docs.google.com/spreadsheets/d/sheet_abcdefghijklmn/edit#gid=0", title: input.title, tabs: [...input.tabs.map((t: any) => t.title), "About"], replayed: false } } };
    return { error: { code: "SHEET_REQUEST_FAILED", message: "" } };
  });
  return { env: { DATA_CONTROL: { sheets: vi.fn(), namingSheet } } as any, sent, namingSheet };
}
const deps = (env: any, call: any = meta) => ({ account, env, call, saved: async () => null, workspaceName: "Demo", now: () => new Date("2026-11-13T20:00:00Z") });
const exportArgs = { platform: "meta_ads", account_id: "act_1", levels: ["campaign"], since: "2026-10-01", until: "2026-10-31", convention: CONVENTION, request_id: REQUEST };
const parse = (content: any) => JSON.parse(content.content[0].text);

describe("the naming audit in a Google Sheet", () => {
  it("checks the linked Google account first, then reads the names and writes one tab per level with the key, the verdicts and the hidden columns", async () => {
    const d = data();
    const out = parse(await callNamingSheet(NAMING_SHEET_EXPORT_TOOL, exportArgs, deps(d.env)));
    expect(d.sent.map((s) => s.mode)).toEqual(["check", "write"]);
    const write = d.sent[1];
    expect(write).toMatchObject({ workspaceId: WS, requestId: REQUEST, connectionId: CONNECTION, title: "Naming audit · Meta act_1 · 2026-11-13" });
    const [tab] = write.tabs;
    expect(tab.title).toBe("Campaigns");
    expect(tab.key).toEqual([["Template", CONVENTION.campaign], ["Ready", "1 name · 300.00 spent"], ["To complete", "1 name · 120.00 spent"]]);
    expect(tab.columns.map((c: any) => c.header)).toEqual(["Check", "Name", "New name", "Apply", "Note", "Spend", "Status", "Proposed", "ID", "Level", "Platform", "Account ID", "Details"]);
    expect(tab.rows.map((r: any[]) => r.slice(0, 6))).toEqual([
      ["Fix", "Promo Xmas FR", "FR_META_TBD_Promo_Xmas", false, "Missing objective code. Does not follow the template: it holds no separator \"_\", where the template has 6 parts and 3 required.", 120],
      ["Rewrite", "FR_META_Perf_Clothing_ReadyToWear", "FR_META_Perf_Clothing_Ready-To-Wear", false, null, 300],
      ["Follows", "FR_META_Perf_Home_Linen", null, null, null, 900],
    ]);
    expect(tab.rows.map((r: any[]) => r[7])).toEqual(["FR_META_TBD_Promo_Xmas", "FR_META_Perf_Clothing_Ready-To-Wear", null]);
    expect(tab.rows[0].slice(-5)).toEqual(["c2", "campaign", "meta_ads", "act_1", "{}"]);
    expect(Object.fromEntries(write.about)).toMatchObject({ Workspace: "Demo", Account: "Meta · act_1", Spend: "2026-10-01 to 2026-10-31", Source: "Passed in this conversation, not saved" });
    expect(out.sheet).toMatchObject({ url: expect.stringContaining("docs.google.com"), googleAccount: "Ada (ada@example.com)", replayed: false });
    expect(out.next).toContain(NAMING_SHEET_READ_TOOL);
  });

  it("writes every name read, not the 400 rows the conversation gets", async () => {
    const d = data();
    const many = vi.fn(async (tool: string) => tool === "meta_get_insights" ? { data: Array.from({ length: 900 }, (_, i) => ({
      campaign_id: `c${i}`, campaign_name: `Winter Sale UK special edition number ${i} with a very long name for the sheet`, spend: String(1000 - i),
    })) } : { data: [] });
    const out = parse(await callNamingSheet(NAMING_SHEET_EXPORT_TOOL, exportArgs, deps(d.env, many)));
    expect(d.sent[1].tabs[0].rows).toHaveLength(900);
    expect(out.coverage).toMatchObject({ names: 900, shown: 900, leftOut: 0 });
    expect(Object.fromEntries(d.sent[1].about)).not.toHaveProperty("Shown");
  });

  it("spends nothing when Google Sheets is not linked, and says where to link it", async () => {
    const d = data({ check: { error: { code: "GOOGLE_SHEETS_NOT_CONNECTED", message: "" } } });
    const call = vi.fn();
    const out = await callNamingSheet(NAMING_SHEET_EXPORT_TOOL, exportArgs, deps(d.env, call)) as any;
    expect(out.isError).toBe(true);
    expect(JSON.stringify(out)).toContain("GOOGLE_SHEETS_NOT_CONNECTED");
    expect(JSON.stringify(out)).toContain("/dashboard/exports");
    expect(call).not.toHaveBeenCalled();
  });

  it("refuses a read-only member and a Data Worker without the method", async () => {
    expect(JSON.stringify(await callNamingSheet(NAMING_SHEET_EXPORT_TOOL, exportArgs, { ...deps(data().env), account: { ...account, permission: "read" } }))).toContain("READ_ONLY");
    expect(JSON.stringify(await callNamingSheet(NAMING_SHEET_EXPORT_TOOL, exportArgs, deps({ DATA_CONTROL: { sheets: vi.fn() } })))).toContain("temporarily unavailable");
  });

  it("turns the typed names into the changes of a rename, one per account and level, with their details", () => {
    const read = { spreadsheet_id: "sheet_abcdefghijklmn", title: "Audit", tabs: [
      { title: "Campaigns", headers: [], rows: [
        { row: 6, cells: { Check: "Fix", Name: "Promo Xmas FR", "New name": "FR_M_Perf_Home_Linen_Xmas", ID: "5", Level: "campaign", Platform: "bing_ads", "Account ID": "189", Details: '{"campaignType":"Search"}' } },
        { row: 7, cells: { Check: "Follows", Name: "Same", "New name": "Same", ID: "6", Level: "campaign", Platform: "bing_ads", "Account ID": "189", Details: "{}" } },
        { row: 8, cells: { Check: "Fix", Name: "Lost", "New name": "X", ID: "", Level: "", Platform: "", "Account ID": "", Details: "" } },
      ] },
      { title: "Ad groups", headers: [], rows: [
        { row: 6, cells: { Name: "Brand", "New name": "FR_Brand", ID: "50", Level: "adset", Platform: "bing_ads", "Account ID": "189", Details: '{"campaignType":"Search","campaignId":"5"}' } },
      ] },
    ] };
    const out = readChanges(read as any);
    expect(out.edited).toBe(2);
    expect(out.changes).toEqual([
      { platform: "bing_ads", account_id: "189", level: "campaign", action: "rename", ids: ["5"], names: { 5: "Promo Xmas FR" }, new_names: { 5: "FR_M_Perf_Home_Linen_Xmas" }, rename_details: { 5: { campaignType: "Search" } } },
      { platform: "bing_ads", account_id: "189", level: "adset", action: "rename", ids: ["50"], names: { 50: "Brand" }, new_names: { 50: "FR_Brand" }, rename_details: { 50: { campaignType: "Search", campaignId: "5" } } },
    ]);
    expect(out.skipped).toEqual(["Campaigns row 8"]);
  });

  it("renames only the ticked rows of a sheet with Apply, names apart the ticked TBD and the edited unticked, and takes the untouched proposals on include_ready", () => {
    const base = { Level: "campaign", Platform: "meta_ads", "Account ID": "act_1", Details: "{}" };
    const read = { spreadsheet_id: "sheet_abcdefghijklmn", title: "Audit", tabs: [{ title: "Campaigns", headers: ["Check", "Name", "New name", "Apply", "Proposed", "ID"], rows: [
      { row: 6, cells: { ...base, Check: "Fix", Name: "a", "New name": "FR_META_Perf_A", Apply: "true", Proposed: "FR_META_Perf_A", ID: "1" } },
      { row: 7, cells: { ...base, Check: "Fix", Name: "b", "New name": "FR_META_TBD_B", Apply: "true", Proposed: "FR_META_TBD_B", ID: "2" } },
      { row: 8, cells: { ...base, Check: "Fix", Name: "c", "New name": "FR_META_Perf_Cee", Apply: "false", Proposed: "FR_META_Perf_C", ID: "3" } },
      { row: 9, cells: { ...base, Check: "Rewrite", Name: "d", "New name": "FR_META_Perf_D", Apply: "false", Proposed: "FR_META_Perf_D", ID: "4" } },
      { row: 10, cells: { ...base, Check: "Fix", Name: "e", "New name": "FR_META_TBD_E", Apply: "false", Proposed: "FR_META_TBD_E", ID: "5" } },
    ] }] };
    const out = readChanges(read as any);
    expect(out.changes.map((c: any) => c.ids)).toEqual([["1"]]);
    expect(out).toMatchObject({ edited: 1, stillTBD: ["Campaigns row 7"], editedNotTicked: ["Campaigns row 8"] });
    const all = readChanges(read as any, { includeReady: true });
    expect(all.changes.map((c: any) => c.ids)).toEqual([["1", "4"]]);
    expect(all).toMatchObject({ edited: 2, takenAsReady: 1, stillTBD: ["Campaigns row 7"], editedNotTicked: ["Campaigns row 8"] });
    const outcomes = outcomeCells(read as any, [{ id: "1", ok: true, new_name: "FR_META_Perf_A" }, { id: "4", ok: false, error: "Name already used." }]);
    expect(outcomes.outcomes.map((o) => o.cells.Apply)).toEqual([null, false]);
  });

  it("never renames a ticked proposal that still holds TBD between spaced separators", () => {
    const base = { Level: "campaign", Platform: "meta_ads", "Account ID": "act_1", Details: "{}", Check: "Fix", Apply: "true" };
    const read = { spreadsheet_id: "sheet_abcdefghijklmn", title: "Audit", tabs: [{ title: "Campaigns", headers: ["Check", "Name", "New name", "Apply", "Proposed", "ID"], rows: [
      { row: 6, cells: { ...base, Name: "RET_ASC_WEB&APP_Winter-Sale", "New name": "META | ACME | TBD | TBD | TBD | TBD | TBD", Proposed: "META | ACME | TBD | TBD | TBD | TBD | TBD", ID: "1" } },
      { row: 7, cells: { ...base, Name: "x", "New name": "META | ACME | TBDX | AUC | CONV | UK | 202612", Proposed: "", ID: "2" } },
    ] }] };
    const out = readChanges(read as any);
    expect(out).toMatchObject({ edited: 1, stillTBD: ["Campaigns row 6"] });
    expect(out.changes.map((c: any) => c.ids)).toEqual([["2"]]);
  });

  it("writes each outcome on the row of its ID: renamed with the old name kept, refused with the platform's words", () => {
    const read = { spreadsheet_id: "s", title: "A", tabs: [{ title: "Campaigns", headers: [], rows: [
      { row: 6, cells: { Name: "Promo Xmas FR", "New name": "FR_New", ID: "c2" } },
      { row: 7, cells: { Name: "Old", "New name": "Bad", ID: "c9" } },
    ] }] };
    const out = outcomeCells(read as any, [{ id: "c2", ok: true, new_name: "FR_New" }, { id: "c9", ok: false, error: "Name already used." }, { id: "zz", ok: true }]);
    expect(out.outcomes).toEqual([
      { tab: "Campaigns", row: 6, cells: { Check: "Renamed", Name: "FR_New", "New name": null, Note: "Was Promo Xmas FR" } },
      { tab: "Campaigns", row: 7, cells: { Check: "Refused", Note: "Name already used." } },
    ]);
    expect(out).toMatchObject({ renamed: 1, refused: 1, missing: ["zz"] });
  });

  it("reads the sheet before writing outcomes, and takes the sheet's link as well as its id", async () => {
    const d = data({
      read: { data: { connection: { id: CONNECTION, label: "Ada" }, read: { spreadsheet_id: "sheet_abcdefghijklmn", title: "A", tabs: [{ title: "Campaigns", headers: [], rows: [{ row: 6, cells: { Name: "Old", "New name": "New", ID: "c1" } }] }] } } },
      outcomes: { data: { connection: { id: CONNECTION, label: "Ada" }, written: { cells: 4 } } },
    });
    const out = parse(await callNamingSheet(NAMING_SHEET_OUTCOMES_TOOL, { spreadsheet_id: "https://docs.google.com/spreadsheets/d/sheet_abcdefghijklmn/edit#gid=0", results: [{ id: "c1", ok: true, new_name: "New" }] }, deps(d.env)));
    expect(d.sent.map((s) => [s.mode, s.spreadsheetId])).toEqual([["read", "sheet_abcdefghijklmn"], ["outcomes", "sheet_abcdefghijklmn"]]);
    expect(out).toEqual({ written: 1, renamed: 1, refused: 0, missing: [] });
  });

  it("sits in the catalogue as discoverable gateway tools: open on every plan, described for the directory", () => {
    const tools = gatewayCatalogue();
    for (const name of [NAMING_SHEET_EXPORT_TOOL, NAMING_SHEET_READ_TOOL, NAMING_SHEET_OUTCOMES_TOOL]) {
      const tool = tools.find((t) => t.name === name)!;
      expect(tool, name).toBeDefined();
      expect(tool.write).toBe(name !== NAMING_SHEET_READ_TOOL);
      expect(featureFor(name)).toBeNull();
      expect(DIRECTORY_DESCRIPTIONS[name]?.length).toBeGreaterThan(60);
    }
  });
});

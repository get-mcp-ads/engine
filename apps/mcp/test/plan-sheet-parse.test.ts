import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readCsv, readXlsx, type Cell, type Grid } from "../src/media-plan/grid";
import { amountOf, dayOf, parsePlan, planMapping, type PlanMapping } from "../src/plan-sheets/parse";
import { PLAN_PLATFORMS } from "../src/plan-sheets/tools";
import { CLIENT_MEMORY_PLAN_LINK_STATEMENTS } from "@get-mcp-ads/db/client-memory";
import { planApply, planLineText } from "@get-mcp-ads/db/plan-sheet-links";

const fixture = (name: string) => readXlsx(new Uint8Array(readFileSync(join(__dirname, "fixtures", name))));
export const PLAN_MAPPING: PlanMapping = planMapping.parse({
  header_row: 4,
  platform: { column: "A", values: { Meta: "meta_ads", "Google Ads": "google_ads", TikTok: "tiktok_ads", Total: "client", "Weekly share": null } },
  account_id: "C",
  periods: [
    { column: "E", from: "2026-12-01", to: "2026-12-06" },
    { column: "F", from: "2026-12-07", to: "2026-12-13" },
    { column: "G", from: "2026-12-14", to: "2026-12-20" },
    { column: "H", from: "2026-12-21", to: "2026-12-27" },
    { column: "I", from: "2026-12-28", to: "2026-12-31" },
  ],
  amount: "D",
  revenue: "J",
  currency: "EUR",
});
const options = { platforms: PLAN_PLATFORMS };
const weeks = (values: number[]) => ["01-06", "07-13", "14-20", "21-27", "28-31"].map((span, i) => ({ from: `2026-12-${span.slice(0, 2)}`, to: `2026-12-${span.slice(3)}`, amount: values[i] }));

function grid(rows: (string | number | null)[][]): Grid {
  const cells: Cell[] = [];
  rows.forEach((row, r) => row.forEach((value, c) => {
    if (value === null || value === "") return;
    const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
    cells.push({ ref, row: r + 1, col: c + 1, value, text: String(value) });
  }));
  return { kind: "xlsx", sheets: [{ name: "Plan", hidden: false, rows: rows.length, cols: Math.max(...rows.map((r) => r.length)), cells, merged: [] }], warnings: [] };
}

describe("plan sheet: the December fixture", () => {
  const plan = parsePlan(fixture("plan-sheet-2026-12.xlsx"), PLAN_MAPPING, options);

  it("reads one target per account and one for the whole client, with the week split", () => {
    expect(plan.errors).toEqual([]);
    expect(plan.sheet).toBe("December 2026 plan");
    expect(plan.layout).toBe("periods");
    const budgets = plan.targets.filter((t) => t.target.metric === "budget_month");
    expect(budgets.map((t) => [t.platform, t.account_id, t.target.value, t.rows])).toEqual([
      [null, null, 370000, [8]],
      ["google_ads", "1234567890", 300000, [6]],
      ["meta_ads", "100200300400500", 50000, [5]],
      ["tiktok_ads", "7000000000000000001", 20000, [7]],
    ]);
    for (const t of budgets) expect(t.target).toMatchObject({ month: "2026-12", currency: "EUR", direction: "exact" });
    expect(budgets.find((t) => t.platform === "meta_ads")!.target.phasing).toEqual(weeks([9000, 13000, 15000, 8000, 5000]));
    expect(budgets.find((t) => t.platform === "google_ads")!.target.phasing).toEqual(weeks([54000, 78000, 90000, 48000, 30000]));
    expect(budgets.find((t) => t.platform === "tiktok_ads")!.target.phasing).toEqual(weeks([3600, 5200, 6000, 3200, 2000]));
    expect(budgets.find((t) => t.platform === null)!.target.phasing).toEqual(weeks([66600, 96200, 111000, 59200, 37000]));
  });

  it("adds up to the sheet's own totals, month by month and week by week", () => {
    expect(plan.months).toEqual([{ month: "2026-12", client: 370000, scopes: 4, platforms: { google_ads: 300000, meta_ads: 50000, tiktok_ads: 20000 }, groups: 0 }].map((m) => expect.objectContaining(m)));
    const accounts = plan.targets.filter((t) => t.platform && t.target.metric === "budget_month");
    const client = plan.targets.find((t) => !t.platform && t.target.metric === "budget_month")!;
    client.target.phasing!.forEach((week, i) => expect(accounts.reduce((sum, t) => sum + t.target.phasing![i].amount!, 0)).toBe(week.amount));
    for (const t of plan.targets.filter((x) => x.target.metric === "budget_month")) expect(t.target.phasing!.reduce((s, p) => s + p.amount!, 0)).toBe(t.target.value);
    expect(plan.warnings.filter((w) => /not the sum/.test(w))).toEqual([]);
  });

  it("skips the share row by mapping and the notes for having no amount", () => {
    expect(plan.skipped).toEqual([{ row: 9, reason: '"Weekly share" mapped to skip' }]);
  });

  it("reads the projected revenue column only where dated revenue targets are accepted", () => {
    const revenue = plan.targets.filter((t) => t.target.metric === "revenue");
    if (revenue.length) {
      expect(revenue.map((t) => [t.platform, t.target.value, t.target.direction, t.target.month])).toEqual([
        [null, 2460000, "min", "2026-12"], ["google_ads", 2100000, "min", "2026-12"], ["meta_ads", 300000, "min", "2026-12"], ["tiktok_ads", 60000, "min", "2026-12"],
      ]);
    } else {
      expect(plan.warnings.some((w) => /revenue column J was read but not saved/.test(w))).toBe(true);
      expect(plan.months[0].revenue).toBeNull();
    }
  });

  it("finds columns by header text as well as by letter", () => {
    const byHeader = parsePlan(fixture("plan-sheet-2026-12.xlsx"), { ...PLAN_MAPPING, account_id: "Account ID", amount: "Monthly budget (EUR)", platform: { ...PLAN_MAPPING.platform!, column: "Platform" } }, options);
    expect(byHeader.errors).toEqual([]);
    expect(byHeader.targets.map((t) => t.target.value)).toEqual(plan.targets.map((t) => t.target.value));
  });

  it("paces on a straight line when the file holds formulas without saved values", () => {
    const raw = parsePlan(fixture("plan-sheet-2026-12-no-values.xlsx"), PLAN_MAPPING, options);
    expect(raw.errors).toEqual([]);
    expect(raw.targets.filter((t) => t.target.metric === "budget_month").map((t) => [t.platform, t.target.value, t.target.phasing ?? null])).toEqual([
      ["google_ads", 300000, null], ["meta_ads", 50000, null], ["tiktok_ads", 20000, null],
    ]);
    expect(raw.warnings.filter((w) => /paced on a straight line/.test(w))).toHaveLength(3);
  });

  it("writes lines that say where they come from, and refuses to write over a person's line", () => {
    const meta = plan.targets.find((t) => t.platform === "meta_ads")!;
    expect(planLineText(meta.target, "media-plan.xlsx")).toBe('Monthly budget in 2026-12: 50000 EUR, planned over 5 periods. From the linked plan sheet "media-plan.xlsx"');
    const person = { id: "11111111-1111-4111-8111-111111111111", platform: "meta_ads", account_id: "100200300400500", target: { ...meta.target, direction: "max" as const, value: 45000 }, plan_link_id: null, text: "hand" };
    const changes = planApply([person], "link", plan.targets, "plan.xlsx");
    expect(changes.conflicts).toEqual([expect.objectContaining({ id: person.id, owner: "person" })]);
    expect(changes.inserts).toHaveLength(plan.targets.length - 1);
    const taken = planApply([person], "link", plan.targets, "plan.xlsx", new Set([person.id]));
    expect(taken.conflicts).toEqual([]);
    expect(taken.updates.map((u) => u.id)).toEqual([person.id]);
  });
});

describe("plan sheet: the weekly split from the share row", () => {
  it("splits each monthly budget by the shares of row 9 when the week cells hold no saved values", () => {
    const out = parsePlan(fixture("plan-sheet-2026-12-no-values.xlsx"), { ...PLAN_MAPPING, shares_row: 9 }, options);
    expect(out.errors).toEqual([]);
    expect(out.warnings.filter((w) => /straight line/.test(w))).toEqual([]);
    expect(out.skipped).toEqual([]);
    const budgets = out.targets.filter((t) => t.target.metric === "budget_month");
    expect(budgets.map((t) => [t.platform, t.target.value, t.target.phasing])).toEqual([
      ["google_ads", 300000, weeks([54000, 78000, 90000, 48000, 30000])],
      ["meta_ads", 50000, weeks([9000, 13000, 15000, 8000, 5000])],
      ["tiktok_ads", 20000, weeks([3600, 5200, 6000, 3200, 2000])],
    ]);
  });
  it("gives the same targets as the week cells of the calculated sheet", () => {
    const fromCells = parsePlan(fixture("plan-sheet-2026-12.xlsx"), PLAN_MAPPING, options).targets;
    const fromShares = parsePlan(fixture("plan-sheet-2026-12.xlsx"), { ...PLAN_MAPPING, shares_row: 9 }, options).targets;
    expect(fromShares).toEqual(fromCells);
  });
  it("reads shares written as percentages, and refuses shares that do not add up to 100%", () => {
    const g = grid([["Platform", "Budget", "W1", "W2"], ["Meta", "1 000 \u20ac", "", ""], ["Share", "", "40 %", "60%"]]);
    const mapping = { header_row: 1, platform: { column: "A", values: { Meta: "meta_ads", Share: null } }, periods: [{ column: "C", from: "2027-02-01", to: "2027-02-14" }, { column: "D", from: "2027-02-15", to: "2027-02-28" }], amount: "B", shares_row: 3, currency: "EUR" };
    expect(parsePlan(g, planMapping.parse(mapping), options).targets[0].target.phasing).toEqual([{ from: "2027-02-01", to: "2027-02-14", amount: 400 }, { from: "2027-02-15", to: "2027-02-28", amount: 600 }]);
    const wrong = grid([["Platform", "Budget", "W1", "W2"], ["Meta", 1000], ["Share", "", 0.4, 0.5]]);
    expect(parsePlan(wrong, planMapping.parse(mapping), options).errors).toEqual(["The shares in row 3 add up to 90%: they must add up to 100%."]);
  });
  it("reads values written with narrow spaces and a decimal comma", () => {
    const g = grid([["Platform", "Account ID", "Monthly budget", "W49", "W50"], ["Meta", "act_100200300400500", "200\u202f000\u00a0\u20ac", "80\u00a0000,00 \u20ac", "120 000 \u20ac"]]);
    const out = parsePlan(g, planMapping.parse({ header_row: 1, platform: { column: "A", values: { Meta: "meta_ads" } }, account_id: "B", periods: [{ column: "D", from: "2026-12-01", to: "2026-12-06" }, { column: "E", from: "2026-12-07", to: "2026-12-31" }], amount: "C", currency: "EUR" }), options);
    expect(out.errors).toEqual([]);
    expect(out.targets[0].target).toMatchObject({ value: 200000, phasing: [{ amount: 80000 }, { amount: 120000 }] });
  });
});

describe("plan sheet: mapping errors say what to fix", () => {
  const book = fixture("plan-sheet-2026-12.xlsx");
  it("names the headers when a column is not found", () => {
    const out = parsePlan(book, { ...PLAN_MAPPING, amount: "Budget" }, options);
    expect(out.targets).toEqual([]);
    expect(out.errors[0]).toMatch(/amount: no column "Budget" in row 4 of "December 2026 plan"\. Headers there: A "Platform", B "Account", C "Account ID", D "Monthly budget \(EUR\)"/);
  });
  it("refuses a platform value mapped to an unknown source", () => {
    const out = parsePlan(book, { ...PLAN_MAPPING, platform: { column: "A", values: { ...PLAN_MAPPING.platform!.values, Meta: "facebook" } } }, options);
    expect(out.errors).toEqual([expect.stringMatching(/maps "Meta" to "facebook", which is not a source key/)]);
  });
  it("refuses periods over two months, and a mapping with no month", () => {
    expect(parsePlan(book, { ...PLAN_MAPPING, periods: [...PLAN_MAPPING.periods!.slice(0, 4), { column: "I", from: "2026-12-28", to: "2027-01-03" }] }, options).errors[0]).toMatch(/span 2026-12 and 2027-01/);
    const { periods: _p, ...noMonth } = PLAN_MAPPING;
    expect(parsePlan(book, noMonth as PlanMapping, options).errors[0]).toMatch(/Say where each row's month or periods are/);
  });
  it("refuses periods that leave days of the month out", () => {
    const out = parsePlan(book, { ...PLAN_MAPPING, periods: PLAN_MAPPING.periods!.slice(0, 4) }, options);
    expect(out.errors.some((e) => /must end on 2026-12-31/.test(e))).toBe(true);
  });
  it("refuses a monthly budget that is not the sum of its weeks", () => {
    const edited = fixture("plan-sheet-2026-12.xlsx");
    edited.sheets[0].cells.find((c) => c.ref === "D5")!.value = 60000;
    const out = parsePlan(edited, PLAN_MAPPING, options);
    expect(out.errors.some((e) => /meta_ads 100200300400500, 2026-12 \(row 5\): the periods add up to 50000, not the monthly budget of 60000 in D/.test(e))).toBe(true);
  });
  it("skips, and says so, a row whose platform is not mapped or whose account is not selected", () => {
    const { Total: _t, ...values } = PLAN_MAPPING.platform!.values;
    const out = parsePlan(book, { ...PLAN_MAPPING, platform: { column: "A", values } }, { ...options, allowed: (platform) => platform !== "tiktok_ads" });
    expect(out.errors).toEqual([]);
    expect(out.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/Row 8: "Total" is not in the platform mapping: skipped/), expect.stringMatching(/Row 7: tiktok_ads account 7000000000000000001 is not selected in this workspace: skipped/)]));
    expect(out.targets.filter((t) => t.target.metric === "budget_month").map((t) => t.platform)).toEqual(["google_ads", "meta_ads"]);
  });
  it("refuses an account ID stored as a number too long to read exactly", () => {
    const g = grid([["Platform", "Account", "Budget"], ["TikTok", 7000000000000000001, 70000]]);
    const out = parsePlan(g, { header_row: 1, platform: { column: "A", values: { TikTok: "tiktok_ads" } }, account_id: "B", month: "2026-12", amount: "C", currency: "EUR" }, options);
    expect(out.errors[0]).toMatch(/B2: the account ID is stored as a number too long to read exactly/);
  });
  it("says which cell is not a number", () => {
    const g = grid([["Platform", "Budget"], ["Meta", "about 2k"]]);
    const out = parsePlan(g, { header_row: 1, platform: { column: "A", values: { Meta: "meta_ads" } }, month: "2026-12", amount: "B", currency: "EUR" }, options);
    expect(out.errors).toEqual(['B2: not a number ("about 2k").']);
  });
});

describe("plan sheet: other layouts", () => {
  it("reads a long layout exported as CSV, one row per week and platform", () => {
    const csv = ["Platform;Account;From;To;Budget", ...[["Meta", "act_100200300400500"], ["Google Ads", "1234567890"]].flatMap(([p, id], k) =>
      ["01/12/2026;06/12/2026;0.18", "07/12/2026;13/12/2026;0.26", "14/12/2026;20/12/2026;0.3", "21/12/2026;27/12/2026;0.16", "28/12/2026;31/12/2026;0.1"].map((w) => {
        const [from, to, share] = w.split(";");
        return `${p};${id};${from};${to};${String((k ? 300000 : 50000) * Number(share)).replace(".", ",")}`;
      }))].join("\r\n");
    const out = parsePlan(readCsv(new TextEncoder().encode(csv), "plan.csv"), planMapping.parse({ header_row: 1, platform: { column: "A", values: { Meta: "meta_ads", "Google Ads": "google_ads" } }, account_id: "B", from_column: "C", to_column: "D", amount: "E", currency: "EUR" }), options);
    expect(out.errors).toEqual([]);
    expect(out.layout).toBe("period_rows");
    expect(out.targets.map((t) => [t.platform, t.target.value, t.target.phasing])).toEqual([
      ["google_ads", 300000, weeks([54000, 78000, 90000, 48000, 30000])],
      ["meta_ads", 50000, weeks([9000, 13000, 15000, 8000, 5000])],
    ]);
  });
  it("reads a row per period, adding up rows of the same scope and week, with a week at zero", () => {
    const g = grid([
      ["Platform", "From", "To", "Budget"],
      ["Meta", "2026-12-01", "2026-12-13", 10000],
      ["Meta", "2026-12-14", "2026-12-24", 0],
      ["Meta", "2026-12-25", "2026-12-31", 5000],
      ["Meta", "2026-12-25", "2026-12-31", 1000],
      ["Google", "2027-01-01", "2027-01-31", 30000],
    ]);
    const out = parsePlan(g, { header_row: 1, platform: { column: "A", values: { Meta: "meta_ads", Google: "google_ads" } }, from_column: "B", to_column: "C", amount: "D", currency: "eur" }, options);
    expect(out.errors).toEqual([]);
    expect(out.targets.map((t) => [t.target.platform, t.target.month, t.target.value, t.target.phasing])).toEqual([
      ["meta_ads", "2026-12", 16000, [{ from: "2026-12-01", to: "2026-12-13", amount: 10000 }, { from: "2026-12-14", to: "2026-12-24", amount: 0 }, { from: "2026-12-25", to: "2026-12-31", amount: 6000 }]],
      ["google_ads", "2027-01", 30000, [{ from: "2027-01-01", to: "2027-01-31", amount: 30000 }]],
    ]);
  });
  it("reads a row per month, by market, without phasing", () => {
    const g = grid([
      ["Month", "Market", "Budget"],
      ["2026-12", "UK", "12 000 \u20ac"],
      ["01/2027", "UK", "9.500,50"],
      ["2026-12", "", "1,200"],
    ]);
    const out = parsePlan(g, { header_row: 1, group: { field: "market", column: "B" }, month_column: "A", amount: "C", currency: "EUR" }, options);
    expect(out.errors).toEqual([]);
    expect(out.targets.map((t) => [t.target.month, t.target.group ?? null, t.target.value, t.target.phasing ?? null])).toEqual([
      ["2026-12", null, 1200, null], ["2026-12", { field: "market", value: "UK" }, 12000, null], ["2027-01", { field: "market", value: "UK" }, 9500.5, null],
    ]);
  });
  it("refuses a period that crosses two months", () => {
    const g = grid([["From", "To", "Budget"], ["2026-12-28", "2027-01-03", 100]]);
    expect(parsePlan(g, { header_row: 1, from_column: "A", to_column: "B", amount: "C", currency: "EUR" }, options).errors[0]).toMatch(/crosses two months/);
  });
});

describe("plan sheet: cell readers", () => {
  const cell = (value: string | number): Cell => ({ ref: "A1", row: 1, col: 1, value, text: String(value) });
  it("reads amounts as people type them", () => {
    expect([36000, "36 000 \u20ac", "36.000", "36,000", "36.000,50", "1,200,000.25", "EUR 12", "-", "x1"].map((v) => amountOf(cell(v)))).toEqual([36000, 36000, 36000, 36000, 36000.5, 1200000.25, 12, null, "invalid"]);
  });
  it("reads days from date cells, ISO text and day/month/year", () => {
    expect([dayOf({ ...cell(46357), date: "2026-12-01" }), dayOf(cell(46357)), dayOf(cell("2026-12-07")), dayOf(cell("7/12/2026")), dayOf(cell("31/02/2026"))]).toEqual(["2026-12-01", "2026-12-01", "2026-12-07", "2026-12-07", "invalid"]);
  });
});

describe("plan sheet: schema", () => {
  const sql = readFileSync(join(__dirname, "..", "..", "..", "packages", "db", "drizzle", "0096_plan_sheet_links.sql"), "utf8");
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  it("keeps 0096 identical to the statements applied on first use", () => {
    const body = normalize(sql);
    for (const statement of CLIENT_MEMORY_PLAN_LINK_STATEMENTS) expect(body).toContain(normalize(statement) + ";");
    const code = sql.split("\n").filter((line) => !line.startsWith("--")).join("\n");
    expect(code.match(/;/g)!.length).toBe(CLIENT_MEMORY_PLAN_LINK_STATEMENTS.length + 2);
  });
  it("stays additive and idempotent", () => {
    for (const statement of CLIENT_MEMORY_PLAN_LINK_STATEMENTS) expect(statement).toMatch(/^(ALTER TABLE client_memory_entries ADD COLUMN IF NOT EXISTS |CREATE (UNIQUE )?INDEX IF NOT EXISTS |CREATE TABLE IF NOT EXISTS )/);
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|UPDATE|TRUNCATE)\b/im);
  });
});

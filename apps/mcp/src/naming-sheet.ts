import { z } from "zod";
import { refuse } from "./errors";
import { handoffLink } from "./handoff";
import { PLATFORM_LABELS } from "./cockpit";
import type { ToolCall } from "./creative-performance";
import { SUGGESTION_PLACEHOLDER } from "./naming-suggest";
import { NAMES_LEVELS, NamesError, checkNames, namesArgs, type ConventionLookup, type NameRow } from "./naming-compliance";
import type { BoundAccount, Env } from "./types";

export const NAMING_SHEET_EXPORT_TOOL = "export_naming_audit_to_sheet";
export const NAMING_SHEET_READ_TOOL = "read_naming_sheet";
export const NAMING_SHEET_OUTCOMES_TOOL = "write_naming_sheet_outcomes";
export const NAMING_SHEET_TOOLS = [NAMING_SHEET_EXPORT_TOOL, NAMING_SHEET_READ_TOOL, NAMING_SHEET_OUTCOMES_TOOL] as const;

const CHECK_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 40_000;
const EXPORTS_PAGE = "/dashboard/exports";
const uuid = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/, "must be a UUID").transform((s) => s.toLowerCase());
const sheetId = z.string().trim().transform((s) => s.match(/\/spreadsheets\/d\/([\w-]{15,200})/)?.[1] ?? s).pipe(z.string().regex(/^[\w-]{15,200}$/, "must be the sheet's link or id"));

export const exportArgs = namesArgs.extend({ request_id: uuid, connection_id: uuid.optional(), title: z.string().trim().min(1).max(120).optional() }).strict();
export const readArgs = z.object({ spreadsheet_id: sheetId, connection_id: uuid.optional(), include_ready: z.boolean().optional() }).strict();
export const outcomesArgs = z.object({
  spreadsheet_id: sheetId,
  connection_id: uuid.optional(),
  results: z.array(z.object({ id: z.string().min(1).max(120), ok: z.boolean(), new_name: z.string().max(512).optional(), error: z.string().max(500).nullable().optional() }).strict()).min(1).max(1000),
}).strict();

const ID_FIELDS = { request_id: { type: "string", description: "A UUID made once for this sheet and sent again on a retry: the same id answers the same sheet and never writes over names typed in it." },
  connection_id: { type: "string", description: "Which linked Google account, by its id; only when the workspace has several (the refusal lists them)." } };
const SHEET_FIELD = { spreadsheet_id: { type: "string", description: "The naming audit sheet's link or id, as export_naming_audit_to_sheet returned it." }, connection_id: ID_FIELDS.connection_id };
const annotations = (title: string, read: boolean) => ({ title, readOnlyHint: read, destructiveHint: false, idempotentHint: true, openWorldHint: true });

export function namingSheetDefinitions(namesSchema: Record<string, unknown>) {
  const base = namesSchema as { properties: Record<string, unknown>; required: string[] };
  return [
    { name: NAMING_SHEET_EXPORT_TOOL, title: "Naming audit to a Google Sheet",
      description: "Writes a naming audit of one ad account to a new Google Sheet in the Drive of the Google account linked to the workspace: the same reading as check_campaign_names (every ad platform; Meta, Google Ads and TikTok over a period with spend), one tab per level with the template and counts above a table of every name, its verdict (Fix, Rewrite, Follows), what breaks the convention, a New name column prefilled with the name the convention gives (TBD where the old name lacked a part) and an Apply checkbox the person ticks to approve it, plus an About tab. Use when the person wants the audit in Google Sheets. Renames nothing.",
      inputSchema: { type: "object", properties: { ...base.properties, ...ID_FIELDS, title: { type: "string", description: "Name of the new spreadsheet." } }, required: [...base.required, "request_id"], additionalProperties: false },
      annotations: annotations("Naming audit to a Google Sheet", false) },
    { name: NAMING_SHEET_READ_TOOL, title: "Read a naming audit sheet",
      description: "Reads back a naming audit Google Sheet made by export_naming_audit_to_sheet and returns the approved names (rows ticked in Apply, filled and without TBD; with include_ready, also every untouched ready proposal), grouped as the changes change_campaigns takes for a rename (platform, account, level, ids, current names, new names and rename details), and names apart the ticked rows still holding TBD and the edited rows left unticked. Renames nothing.",
      inputSchema: { type: "object", properties: { ...SHEET_FIELD, include_ready: { type: "boolean", description: "Also take every Fix or Rewrite row whose New name is still the untouched, complete proposal, as if ticked. Only when the person asked to approve all ready proposals." } }, required: ["spreadsheet_id"], additionalProperties: false },
      annotations: annotations("Read a naming audit sheet", true) },
    { name: NAMING_SHEET_OUTCOMES_TOOL, title: "Write rename outcomes to the sheet",
      description: "Writes each rename's outcome back into the naming audit Google Sheet, found by ID: a renamed row reads Renamed with its new name and the old one in Note, a refused row reads Refused with the platform's words. Use after change_campaigns applied a rename confirmed from the sheet.",
      inputSchema: { type: "object", properties: { ...SHEET_FIELD, results: { type: "array", minItems: 1, maxItems: 1000, description: "One per item of the rename: id, ok, new_name (for ok), error (the platform's words when refused).",
        items: { type: "object", properties: { id: { type: "string" }, ok: { type: "boolean" }, new_name: { type: "string" }, error: { type: ["string", "null"] } }, required: ["id", "ok"], additionalProperties: false } } }, required: ["spreadsheet_id", "results"], additionalProperties: false },
      annotations: annotations("Write rename outcomes to the sheet", false) },
  ];
}

type Kind = "check" | "name" | "newName" | "apply" | "note" | "spend" | "status" | "parent" | "hidden";
type Column = { header: string; kind: Kind };
type Cell = string | number | boolean | null;
export type SheetTab = { title: string; key: [string, string][]; columns: Column[]; rows: Cell[][] };

const VERDICT: Record<NameRow["verdict"], string> = { fix: "Fix", rewrite: "Rewrite", follows: "Follows" };
const LEVEL_WORDS: Record<string, [string, string, string]> = {
  meta_ads: ["Campaigns", "Ad sets", "Ads"], snapchat_ads: ["Campaigns", "Ad squads", "Ads"], x_ads: ["Campaigns", "Line items", "Ads"],
  linkedin_ads: ["Campaign groups", "Campaigns", "Creatives"],
};
const tabTitle = (platform: string, level: (typeof NAMES_LEVELS)[number]) => (LEVEL_WORDS[platform] ?? ["Campaigns", "Ad groups", "Ads"])[NAMES_LEVELS.indexOf(level)];
const HIDDEN = ["Proposed", "ID", "Level", "Platform", "Account ID", "Details"] as const;
const PLACEHOLDER = new RegExp(`(^|[^A-Za-z0-9])${SUGGESTION_PLACEHOLDER}([^A-Za-z0-9]|$)`);
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const PART_WORDS: Record<string, string> = { objectiveCode: "objective code", platformCode: "platform code", campaignTypeCode: "campaign type code", matchTypeCode: "match type code" };
const words = (keys: string[]) => keys.map((k) => PART_WORDS[k] ?? k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());
const and = (list: string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
const note = (r: NameRow) => {
  const lines = (r.problems ?? []).map((p) => (p.startsWith(`"${r.name}" does not follow the template`) ? `Does not follow the template${p.match(/: (?:it holds no separator |it has \d+ parts, |"[^"]*" holds a blank).*$/)?.[0] ?? ""}.` : p));
  const missing = r.suggestion && r.suggestion.state !== "ready" && r.suggestion.missing.length ? [`Missing ${and(words(r.suggestion.missing))}.`] : [];
  const unplaced = r.suggestion?.unplaced?.length ? [`Not placed: ${r.suggestion.unplaced.join(", ")}.`] : [];
  const rest = missing.length ? lines.filter((l) => l !== "Does not follow the template.") : lines;
  return [...missing, ...unplaced, ...rest].join(missing.length && !unplaced.length && rest.length === 1 ? " " : "\n") || null;
};
const ready = (r: NameRow) => r.verdict === "rewrite" || (r.verdict === "fix" && r.suggestion?.state === "ready");

export const SHEET_LIMITS = { rows: Number.MAX_SAFE_INTEGER, chars: Number.MAX_SAFE_INTEGER };

export function sheetTabs(result: Awaited<ReturnType<typeof checkNames>>): SheetTab[] {
  const withSpend = result.period !== null;
  const templates = result.convention.templates as Record<string, string>;
  return NAMES_LEVELS.filter((level) => result.rows.some((r) => r.level === level)).map((level) => {
    const rows = result.rows.filter((r) => r.level === level);
    const count = (pick: (r: NameRow) => boolean) => {
      const of = rows.filter(pick);
      if (!of.length) return "None";
      const spent = of.reduce((s, r) => s + (r.spend ?? 0), 0);
      return `${of.length} ${of.length === 1 ? "name" : "names"}${withSpend ? ` · ${money(spent)} spent` : ""}`;
    };
    const columns: Column[] = [
      { header: "Check", kind: "check" }, { header: "Name", kind: "name" }, { header: "New name", kind: "newName" }, { header: "Apply", kind: "apply" }, { header: "Note", kind: "note" },
      ...(withSpend ? [{ header: "Spend", kind: "spend" as const }] : []), { header: "Status", kind: "status" },
      ...(level !== "campaign" ? [{ header: "Campaign", kind: "parent" as const }] : []), ...(level === "ad" ? [{ header: "Ad set", kind: "parent" as const }] : []),
      ...HIDDEN.map((header) => ({ header, kind: "hidden" as const })),
    ];
    return {
      title: tabTitle(result.platform, level),
      key: [["Template", templates[level === "adset" ? "adSet" : level] ?? ""], ["Ready", count(ready)], ["To complete", count((r) => r.verdict === "fix" && !ready(r))]],
      columns,
      rows: rows.map((r) => [
        VERDICT[r.verdict], r.name, r.suggestion?.name ?? null, r.verdict === "follows" ? null : false, note(r),
        ...(withSpend ? [r.spend] : []), r.status,
        ...(level !== "campaign" ? [r.campaign] : []), ...(level === "ad" ? [r.adset] : []),
        r.suggestion?.name ?? null, r.id, level, result.platform, result.account_id, JSON.stringify(r.details ?? {}),
      ]),
    };
  });
}

export function aboutLines(result: Awaited<ReturnType<typeof checkNames>>, workspace: string, now: Date): [string, string][] {
  const label = PLATFORM_LABELS[result.platform] ?? result.platform;
  const templates = result.convention.templates as Record<string, string>;
  return [
    ["Workspace", workspace],
    ["Account", `${label} · ${result.account_id}`],
    ["Spend", result.period ? `${result.period.since} to ${result.period.until}` : `Not read on ${label}`],
    ["Read", now.toISOString().slice(0, 16).replace("T", " ") + " UTC"],
    ...(result.coverage.leftOut ? [["Shown", `${result.coverage.shown} of ${result.coverage.names} names`] as [string, string]] : []),
    ["", ""],
    ["Campaign template", templates.campaign ?? ""], ["Ad set template", templates.adSet ?? ""], ["Ad template", templates.ad ?? ""],
    ["Separator", `${result.convention.separator} (${result.convention.separator === "_" ? "underscore" : "separator"})`],
    ["TBD", "A part the old name did not contain. Replace it before you tick Apply."],
    ["Enforcement", result.convention.enforcement === "block" ? "Block. A name that breaks the convention is refused until it follows." : "Warn. A name that breaks the convention is flagged in the preview and can still be applied."],
    ["Source", result.convention.source.startsWith("saved") ? "Saved for the workspace" : "Passed in this conversation, not saved"],
  ];
}

type Gateway = NonNullable<NonNullable<Env["DATA_CONTROL"]>["namingSheet"]>;
type Reply = Awaited<ReturnType<Gateway>>;
type Content = ReturnType<typeof refuse>;

async function ask(gateway: Gateway, input: Parameters<Gateway>[0], timeoutMs: number): Promise<Reply | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await Promise.race([gateway(input), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
    return reply && typeof reply === "object" && (reply.data || reply.error) ? reply : null;
  } catch (error) {
    console.warn("[naming-sheet] the Data backend did not answer", error instanceof Error ? error.name : "error");
    return null;
  } finally { if (timer) clearTimeout(timer); }
}

const unavailable = (): Content => refuse("Google Sheets is temporarily unavailable for the naming audit.", {
  code: "SOURCE_TEMPORARILY_UNAVAILABLE", recoverable: true, human_action_required: false,
  next_action: "Tell the person, and offer the audit in the conversation or in a Claude Sheet instead (check_campaign_names). Do not retry right away.",
});

function dataRefusal(error: NonNullable<Reply["error"]>, link: string): Content {
  switch (error.code) {
    case "GOOGLE_SHEETS_NOT_CONNECTED":
    case "GOOGLE_RECONNECT_REQUIRED":
      return refuse(error.code === "GOOGLE_SHEETS_NOT_CONNECTED" ? "Google Sheets is not connected for this workspace. Connect it on the Exports page, then ask again." : "Google Sheets needs to be connected again on the Exports page.", {
        code: error.code, recoverable: false, human_action_required: true, url: link,
        next_action: "Give the person the link to connect Google Sheets, then repeat the same call. The audit can also be shown in the conversation or a Claude Sheet.",
      });
    case "GOOGLE_CONNECTION_CHOICE": {
      const choices = (error.connections ?? []).map((c) => ({ id: c.id, label: c.label }));
      return refuse(`Several Google accounts are connected to this workspace: ${choices.map((c) => c.label).join("; ")}. Ask the person which one to use.`, {
        code: error.code, recoverable: true, human_action_required: true, choices,
        next_action: "Ask the person which Google account, then repeat the same call with its id as connection_id.",
      });
    }
    case "NAMING_SHEET_NOT_FOUND":
      return refuse("This is not a naming audit sheet of this workspace in the linked Google account.", {
        code: "BAD_ARGUMENTS", recoverable: false, human_action_required: true,
        next_action: "Ask the person for the link export_naming_audit_to_sheet gave, or make a new audit sheet.",
      });
    case "GOOGLE_UNAVAILABLE":
    case "GOOGLE_REFRESH_PENDING":
    case "GOOGLE_CONNECTION_CHANGED": {
      const wait = error.retry_after && error.retry_after > 0 ? error.retry_after : 30;
      return refuse("Google is not answering right now. Repeat the same call in a moment.", {
        code: "GOOGLE_UNAVAILABLE", recoverable: true, human_action_required: false, retry_after: wait,
        next_action: `Wait ${wait} seconds, then repeat the same call (the same request_id never makes a second sheet).`,
      });
    }
    case "GOOGLE_DESTINATION_ERROR":
      return refuse("Google refused to create, read or write the sheet in the linked account.", {
        code: error.code, recoverable: false, human_action_required: true, url: link,
        next_action: "Tell the person Google refused the file in the linked account; another account can be connected on the Exports page.",
      });
    case "READ_ONLY":
      return refuse("This workspace is read only. Ask an administrator for Read + Write access.", {
        code: "READ_ONLY", recoverable: false, human_action_required: true, next_action: "Ask a workspace administrator to update your access.",
      });
    case "INVALID_REQUEST":
      return refuse(`The sheet refused this write: ${error.message}`, {
        code: "BAD_ARGUMENTS", recoverable: false, human_action_required: false, next_action: "Read the sheet again with read_naming_sheet and fix the call.",
      });
    default:
      console.warn("[naming-sheet] refused by the Data backend", { code: error.code });
      return unavailable();
  }
}

const json = (value: unknown): Content => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value as Record<string, unknown> }) as Content;
const bad = (message: string): Content => refuse(message, { code: "BAD_ARGUMENTS", recoverable: false, human_action_required: false, next_action: "Fix the arguments from the tool's input schema, then call it again." });
const issues = (error: z.ZodError) => error.issues.map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`).join(" ");

type Deps = { account: BoundAccount; env: Env; call: ToolCall; saved: ConventionLookup; workspaceName: string | null; now?: () => Date };

export async function callNamingSheet(name: string, raw: Record<string, unknown>, deps: Deps): Promise<Content | null> {
  if (!(NAMING_SHEET_TOOLS as readonly string[]).includes(name)) return null;
  const { account, env } = deps;
  const control = env.DATA_CONTROL;
  if (account.dev || !control || typeof control.namingSheet !== "function") return unavailable();
  if (account.permission === "read") return refuse("This workspace is read only. Ask an administrator for Read + Write access.", { code: "READ_ONLY", recoverable: false, human_action_required: true, next_action: "Ask a workspace administrator to update your access." });
  const gateway: Gateway = (input) => control.namingSheet!(input);
  const identity = { ...(account.workspaceId ? { workspaceId: account.workspaceId } : {}), orgId: account.orgId, clerkUserId: account.clerkUserId };
  const link = () => handoffLink(env, account, EXPORTS_PAGE, account.workspaceId);

  if (name === NAMING_SHEET_EXPORT_TOOL) {
    const parsed = exportArgs.safeParse(raw);
    if (!parsed.success) return bad(`Invalid naming sheet request: ${issues(parsed.error)}`);
    const { request_id, connection_id, title, ...names } = parsed.data;
    const checked = await ask(gateway, { ...identity, mode: "check", ...(connection_id ? { connectionId: connection_id } : {}) }, CHECK_TIMEOUT_MS);
    if (!checked) return unavailable();
    if (checked.error || !checked.data) return dataRefusal(checked.error ?? { code: "SHEET_REQUEST_FAILED", message: "" }, await link());
    let result: Awaited<ReturnType<typeof checkNames>>;
    try { result = await checkNames(deps.call, names, deps.saved, SHEET_LIMITS); }
    catch (error) { if (error instanceof NamesError) return bad(error.message); throw error; }
    const tabs = sheetTabs(result);
    if (!tabs.length) return bad(`No names were read on this account${result.warnings.length ? `: ${result.warnings.join(" ")}` : "."} No sheet was made.`);
    const now = (deps.now ?? (() => new Date()))();
    const label = PLATFORM_LABELS[result.platform] ?? result.platform;
    const written = await ask(gateway, { ...identity, mode: "write", requestId: request_id, connectionId: checked.data.connection.id,
      title: title ?? `Naming audit · ${label} ${result.account_id} · ${now.toISOString().slice(0, 10)}`,
      tabs, about: aboutLines(result, deps.workspaceName ?? "", now) }, WRITE_TIMEOUT_MS);
    if (!written) return refuse("The sheet could not be confirmed. Repeat the same call with the same request_id: it never makes a second sheet.", { code: "GOOGLE_UNAVAILABLE", recoverable: true, human_action_required: false, retry_after: 30, next_action: "Wait 30 seconds, then repeat the same call with the same request_id." });
    if (written.error || !written.data?.sheet) return dataRefusal(written.error ?? { code: "SHEET_REQUEST_FAILED", message: "" }, await link());
    const { sheet } = written.data;
    return json({
      sheet: { url: sheet.url, spreadsheet_id: sheet.spreadsheet_id, title: sheet.title, tabs: sheet.tabs, googleAccount: written.data.connection.label, replayed: sheet.replayed },
      summary: result.summary, convention: result.convention, coverage: result.coverage, warnings: result.warnings,
      next: `Give the person the link and say which Google account holds it. Each wrong name has its proposal in New name: they tick Apply to approve it, edit it first if they want (replacing any TBD), then say when it is ready (or ask to approve every ready proposal: read with include_ready): read it with ${NAMING_SHEET_READ_TOOL}, preview the rename with change_campaigns, and apply only after they confirm.`,
    });
  }

  if (name === NAMING_SHEET_READ_TOOL) {
    const parsed = readArgs.safeParse(raw);
    if (!parsed.success) return bad(`Invalid naming sheet request: ${issues(parsed.error)}`);
    const got = await ask(gateway, { ...identity, mode: "read", spreadsheetId: parsed.data.spreadsheet_id, ...(parsed.data.connection_id ? { connectionId: parsed.data.connection_id } : {}) }, WRITE_TIMEOUT_MS);
    if (!got) return unavailable();
    if (got.error || !got.data?.read) return dataRefusal(got.error ?? { code: "SHEET_REQUEST_FAILED", message: "" }, await link());
    return json(readChanges(got.data.read, { includeReady: parsed.data.include_ready }));
  }

  const parsed = outcomesArgs.safeParse(raw);
  if (!parsed.success) return bad(`Invalid naming sheet request: ${issues(parsed.error)}`);
  const connection = parsed.data.connection_id ? { connectionId: parsed.data.connection_id } : {};
  const got = await ask(gateway, { ...identity, mode: "read", spreadsheetId: parsed.data.spreadsheet_id, ...connection }, WRITE_TIMEOUT_MS);
  if (!got) return unavailable();
  if (got.error || !got.data?.read) return dataRefusal(got.error ?? { code: "SHEET_REQUEST_FAILED", message: "" }, await link());
  const plan = outcomeCells(got.data.read, parsed.data.results);
  if (!plan.outcomes.length) return bad(`None of these IDs is in the sheet (${plan.missing.slice(0, 5).join(", ")}). Read it again with ${NAMING_SHEET_READ_TOOL}.`);
  const written = await ask(gateway, { ...identity, mode: "outcomes", spreadsheetId: parsed.data.spreadsheet_id, outcomes: plan.outcomes, ...connection }, WRITE_TIMEOUT_MS);
  if (!written) return unavailable();
  if (written.error || !written.data?.written) return dataRefusal(written.error ?? { code: "SHEET_REQUEST_FAILED", message: "" }, await link());
  return json({ written: plan.outcomes.length, renamed: plan.renamed, refused: plan.refused, missing: plan.missing });
}

type Read = NonNullable<NonNullable<Reply["data"]>["read"]>;

export function readChanges(read: Read, options: { includeReady?: boolean } = {}) {
  const edited: { tab: string; row: number; platform: string; account_id: string; level: string; id: string; name: string; new_name: string; details: Record<string, string>; ready: boolean }[] = [];
  const skipped: string[] = [], placeholder: string[] = [], unticked: string[] = [];
  for (const tab of read.tabs) {
    const hasApply = tab.headers.includes("Apply");
    for (const r of tab.rows) {
      const c = r.cells, newName = (c["New name"] ?? "").trim(), at = `${tab.title} row ${r.row}`;
      if (!newName || newName === c.Name) continue;
      const proposed = (c.Proposed ?? "").trim();
      const ticked = /^true$/i.test((c.Apply ?? "").trim());
      const ready = !ticked && Boolean(options.includeReady) && newName === proposed && /^(Fix|Rewrite)$/.test(c.Check ?? "");
      if (hasApply && !ticked && !ready) { if (newName !== proposed) unticked.push(at); continue; }
      if (PLACEHOLDER.test(newName)) { if (ticked || !hasApply) placeholder.push(at); continue; }
      if (!c.ID || !c.Level || !c.Platform || !c["Account ID"]) { skipped.push(at); continue; }
      let details: Record<string, string> = {};
      try { const d = JSON.parse(c.Details || "{}"); if (d && typeof d === "object") details = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, String(v)])); } catch { /* No details: the rename needs none. */ }
      edited.push({ tab: tab.title, row: r.row, platform: c.Platform, account_id: c["Account ID"], level: c.Level, id: c.ID, name: c.Name, new_name: newName, details, ready });
    }
  }
  const groups = new Map<string, typeof edited>();
  for (const e of edited) groups.set(`${e.platform}|${e.account_id}|${e.level}`, [...(groups.get(`${e.platform}|${e.account_id}|${e.level}`) ?? []), e]);
  const changes = [...groups.values()].flatMap((list) => {
    const out = [];
    for (let i = 0; i < list.length; i += 100) {
      const part = list.slice(i, i + 100);
      const details = part.filter((e) => Object.keys(e.details).length);
      out.push({ platform: part[0].platform, account_id: part[0].account_id, level: part[0].level, action: "rename", ids: part.map((e) => e.id),
        names: Object.fromEntries(part.map((e) => [e.id, e.name])), new_names: Object.fromEntries(part.map((e) => [e.id, e.new_name])),
        ...(details.length ? { rename_details: Object.fromEntries(details.map((e) => [e.id, e.details])) } : {}) });
    }
    return out;
  });
  const takenReady = edited.filter((e) => e.ready).length;
  return {
    sheet: { spreadsheet_id: read.spreadsheet_id, title: read.title },
    edited: edited.length,
    ...(takenReady ? { takenAsReady: takenReady } : {}),
    changes,
    rows: edited.map(({ tab, row, id, name, new_name }) => ({ tab, row, id, name, new_name })),
    ...(placeholder.length ? { stillTBD: placeholder, stillTBDReason: `These names still hold ${SUGGESTION_PLACEHOLDER}: replace it in New name before they can be renamed.` } : {}),
    ...(unticked.length ? { editedNotTicked: unticked, editedNotTickedReason: "These names were edited but Apply is not ticked: they are left as they are until the person ticks them." } : {}),
    ...(skipped.length ? { skipped, skippedReason: "These rows lost their hidden ID, level, platform or account: they cannot be renamed from the sheet." } : {}),
    next: edited.length
      ? `Call change_campaigns with changes (at most 12 changes and 100 names per preview; split otherwise) and no confirm token, show the preview, apply only after the person confirms, then write each result back with ${NAMING_SHEET_OUTCOMES_TOOL}.${unticked.length || placeholder.length ? " Say which rows were left aside and why." : ""}`
      : unticked.length || placeholder.length ? "Nothing is ready to rename: say which rows were left aside and why." : "No name is ticked in Apply: nothing to rename. To take every untouched proposal, read again with include_ready.",
  };
}

export function outcomeCells(read: Read, results: z.output<typeof outcomesArgs>["results"]) {
  const where = new Map<string, { tab: string; row: number; name: string; newName: string; apply: boolean }>();
  for (const tab of read.tabs) for (const r of tab.rows) if (r.cells.ID) where.set(r.cells.ID, { tab: tab.title, row: r.row, name: r.cells.Name ?? "", newName: r.cells["New name"] ?? "", apply: tab.headers.includes("Apply") });
  const outcomes: { tab: string; row: number; cells: Record<string, string | boolean | null> }[] = [];
  const missing: string[] = [];
  let renamed = 0, refused = 0;
  for (const res of results) {
    const at = where.get(res.id);
    if (!at) { missing.push(res.id); continue; }
    if (res.ok) {
      renamed++;
      outcomes.push({ tab: at.tab, row: at.row, cells: { Check: "Renamed", Name: res.new_name ?? (at.newName || at.name), "New name": null, ...(at.apply ? { Apply: null } : {}), Note: `Was ${at.name}` } });
    } else {
      refused++;
      outcomes.push({ tab: at.tab, row: at.row, cells: { Check: "Refused", ...(at.apply ? { Apply: false } : {}), Note: res.error?.trim() || "The platform refused this rename." } });
    }
  }
  return { outcomes, renamed, refused, missing };
}

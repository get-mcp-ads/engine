import { z } from "zod";
import { openRequestState, sealRequestState } from "./mrtr";
import { PLATFORM_LABELS } from "./cockpit";
import type { BoundAccount, Env } from "./types";
import { entityStatuses, type Budget, type EntityStatus } from "./entity-status";
import { RENAME_MATRIX, type RenameLevel, type RenameSource } from "./rename";
import { readName, type Convention } from "./launcher/naming-check";
import type { NameLevel } from "./media-plan/naming";

export const CHANGE_PLATFORMS = ["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads", "snapchat_ads", "linkedin_ads",
  "reddit_ads", "x_ads", "apple_ads", "amazon_ads", "bing_ads", "openai_ads"] as const;
const STATUS_PLATFORMS = new Set(["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads", "snapchat_ads", "linkedin_ads", "openai_ads"]);

export const MAX_ITEMS = 100;

export const changeCampaignsArgs = z.object({
  workspace_id: z.string().min(1).max(120).optional().describe("Client workspace of the account, from list_accounts or the cockpit."),
  platform: z.enum(CHANGE_PLATFORMS).describe("Advertising platform. Renaming works on every one; pausing and budgets on Meta, Google, TikTok, Pinterest, Snapchat, LinkedIn, ChatGPT Ads."),
  account_id: z.string().min(1).max(120).describe("Ad account ID as listed by list_accounts."),
  level: z.enum(["campaign", "adset", "ad"]).describe("campaign (LinkedIn: campaign group), adset for Meta ad sets, Google, TikTok, Pinterest ad groups, Snapchat ad squads and LinkedIn campaigns, or ad (pause and activate only)."),
  ids: z.array(z.string().min(1).max(120)).min(1).max(MAX_ITEMS).describe(`The campaign, ad set or ad IDs to change, at most ${MAX_ITEMS} in one preview.`),
  names: z.record(z.string(), z.string().max(200)).optional().describe("Optional display names by ID, shown in the preview."),
  action: z.enum(["pause", "activate", "set_daily_budget", "set_lifetime_budget", "rename"]).describe("pause, activate, set_daily_budget, set_lifetime_budget (rows with a lifetime budget: Meta, TikTok, ChatGPT Ads), or rename (new_names)."),
  new_names: z.record(z.string(), z.string().trim().min(1).max(512)).optional().describe("For rename: the new name of each ID, every ID once."),
  rename_details: z.record(z.string(), z.record(z.string(), z.string().trim().min(1).max(120))).optional().describe("For rename, by ID, what some platforms need besides the ID: Microsoft Advertising campaignType (and campaignId for an ad group), Amazon adProduct."),
  daily_budget: z.number().positive().max(10_000_000).optional().describe("New daily budget in the account currency (major units), for set_daily_budget."),
  lifetime_budget: z.number().positive().max(100_000_000).optional().describe("New lifetime (total) budget in the account currency (major units), for set_lifetime_budget."),
  currency: z.string().length(3).optional().describe("Account currency, required by Meta and LinkedIn budgets."),
  confirm_token: z.string().max(4096).optional().describe("Token from the preview. Only after the person confirmed the displayed preview."),
  reason: z.string().trim().min(1).max(500).optional().describe("Why, in the person's words, for the client journal. Not bound to the token: it can be given at the confirmation."),
}).strict();
export type ChangeCampaignsArgs = z.infer<typeof changeCampaignsArgs>;

type Call = (tool: string, args: Record<string, unknown>) => Promise<unknown>;
type Plan = { tool: string; args: Record<string, unknown> };

export type GoogleBudget = { budgetId: string; shared: boolean; sharedWith?: { id: string; name: string | null }[] };

const isBudget = (a: ChangeCampaignsArgs) => a.action === "set_daily_budget" || a.action === "set_lifetime_budget";
const isRename = (a: ChangeCampaignsArgs) => a.action === "rename";

export type NamingLookup = (platform: string, accountId: string) => Promise<Convention | null>;

const RENAME_LEVEL: Record<ChangeCampaignsArgs["level"], RenameLevel> = { campaign: "campaign", adset: "ad_group", ad: "ad" };
const NAME_LEVEL: Record<ChangeCampaignsArgs["level"], NameLevel> = { campaign: "campaign", adset: "adSet", ad: "ad" };

export function renamePlan(a: ChangeCampaignsArgs, id: string, name: string, details: Record<string, string> = {}): Plan | string {
  const entries = RENAME_MATRIX[a.platform as RenameSource] ?? [];
  const level = RENAME_LEVEL[a.level];
  const entry = entries.find((e) => e.level === level && e.tool) ?? entries.find((e) => e.level === level);
  const label = PLATFORM_LABELS[a.platform] ?? a.platform;
  if (!entry) return `Renaming is not available here for ${label}.`;
  if (!entry.tool || !entry.params || entry.params.length < 2) return `${label} ${entry.native}s cannot be renamed: ${entry.reason ?? "the platform's API does not allow it"}. Nothing was changed.`;
  const [accountParam, ...rest] = entry.params;
  const idParam = [...rest].reverse().find((p) => /(Id|_id)$/.test(p))!;
  const extras = rest.filter((p) => p !== idParam);
  const missing = extras.filter((p) => !details[p]);
  if (missing.length) return `Renaming a ${label} ${entry.native} needs ${missing.join(" and ")} for ${id}, in rename_details. Nothing was changed.`;
  return { tool: entry.tool, args: { [accountParam]: a.account_id, ...Object.fromEntries(extras.map((p) => [p, details[p]])), [idParam]: id, name } };
}

type NameCheck = { name: string; verdict: "follows" | "rewrite" | "fix" | null; problems: string[]; asked: string };

function budgetFits(a: ChangeCampaignsArgs, id: string, current: Budget | null | undefined): string | null {
  if (!isBudget(a) || current === undefined || a.platform === "google_ads") return null;
  const name = a.names?.[id] ?? id;
  const what = a.level === "campaign" ? "campaign" : a.platform === "meta_ads" ? "ad set" : "ad group";
  if (current === null) return a.level === "campaign"
    ? `${name} has no campaign budget: its ${a.platform === "meta_ads" ? "ad sets" : "ad groups"} hold the budgets. Change them instead. Nothing was changed.`
    : `The budget of ${what} ${name} could not be read. Nothing was changed.`;
  if (current.from === "campaign") return `${name} uses its campaign's budget: change the campaign's budget instead. Nothing was changed.`;
  if (current.period === "unlimited") return a.level === "campaign"
    ? `${name} has no budget limit on ${PLATFORM_LABELS[a.platform] ?? a.platform}: set budgets on its ad groups instead. Nothing was changed.`
    : `${name} has no budget limit on ${PLATFORM_LABELS[a.platform] ?? a.platform}, and neither has its campaign: there is no budget to change. Nothing was changed.`;
  if (a.action === "set_daily_budget" && current.period === "lifetime") return `${name} has a lifetime budget: set its lifetime budget instead. Nothing was changed.`;
  if (a.action === "set_lifetime_budget" && current.period === "daily") return `${name} has a daily budget: set its daily budget instead. Nothing was changed.`;
  return null;
}

export function planFor(a: ChangeCampaignsArgs, id: string, googleBudgets: Record<string, GoogleBudget> = {}, current?: Budget | null): Plan | string {
  if (!STATUS_PLATFORMS.has(a.platform)) return `Pausing, reactivating and budgets of ${PLATFORM_LABELS[a.platform] ?? a.platform} are not available here: ask in the conversation. Renaming is.`;
  const status = a.action === "pause" ? "pause" : a.action === "activate" ? "activate" : null;
  const lifetime = a.action === "set_lifetime_budget";
  const budget = a.action === "set_daily_budget" ? a.daily_budget : lifetime ? a.lifetime_budget : undefined;
  if (a.action === "set_daily_budget" && !budget) return "Give the new daily budget.";
  if (lifetime && !budget) return "Give the new lifetime budget.";
  if (lifetime && !["meta_ads", "tiktok_ads", "openai_ads"].includes(a.platform)) return `${PLATFORM_LABELS[a.platform] ?? a.platform} budgets are changed as daily budgets here.`;
  const misfit = budgetFits(a, id, current);
  if (misfit) return misfit;
  if (a.level === "ad") {
    if (!status) return "An ad has no budget of its own: change its ad set or ad group instead.";
    switch (a.platform) {
      case "meta_ads": return { tool: "meta_update_ad_status", args: { adId: id, adAccountId: a.account_id, status: status === "pause" ? "PAUSED" : "ACTIVE" } };
      case "tiktok_ads": return { tool: "tiktok_update_ad_status", args: { advertiserId: a.account_id, entityId: id, status: status === "pause" ? "DISABLE" : "ENABLE" } };
      case "pinterest_ads": return { tool: "pinterest_update_ad_status", args: { adAccountId: a.account_id, adId: id, status: status === "pause" ? "PAUSED" : "ACTIVE" } };
      case "google_ads": return "Pausing a single Google ad is not available here: pause its ad group, or ask in the conversation.";
      case "snapchat_ads": return { tool: "snapchat_update_status", args: { adAccountId: a.account_id, kind: "ad", entityId: id, status: status === "pause" ? "PAUSED" : "ACTIVE" } };
      case "linkedin_ads": return { tool: "linkedin_update_entity", args: { adAccountId: a.account_id, kind: "creatives", entityId: id, fields: { intendedStatus: status === "pause" ? "PAUSED" : "ACTIVE" } } };
      case "openai_ads": return { tool: "openai_ads_update_ad_status", args: { adAccountId: a.account_id, adId: id, status: status === "pause" ? "paused" : "active" } };
    }
    return `This change is not available here for ${PLATFORM_LABELS[a.platform] ?? a.platform} ads.`;
  }
  switch (a.platform) {
    case "meta_ads": {
      const key = a.level === "campaign" ? "campaignId" : "adSetId";
      if (status) return { tool: a.level === "campaign" ? "meta_update_campaign_status" : "meta_update_adset_status", args: { [key]: id, adAccountId: a.account_id, status: status === "pause" ? "PAUSED" : "ACTIVE" } };
      if (!a.currency) return "The account currency is needed to change a Meta budget.";
      return { tool: a.level === "campaign" ? "meta_update_campaign_budget" : "meta_update_adset_budget", args: { [key]: id, adAccountId: a.account_id, currency: a.currency, [lifetime ? "lifetimeBudget" : "dailyBudget"]: budget } };
    }
    case "google_ads": {
      if (!status) {
        if (a.level !== "campaign") return "A Google Ads ad group has no budget of its own: change its campaign's budget.";
        const own = googleBudgets[id];
        if (!own) return `The budget of Google campaign ${id} could not be read. Nothing was changed.`;
        return { tool: "google_ads_update_campaign_budget", args: { customerId: a.account_id, budgetId: own.budgetId, dailyAmount: budget } };
      }
      return { tool: a.level === "campaign" ? "google_ads_update_campaign_status" : "google_ads_update_adgroup_status", args: { customerId: a.account_id, [a.level === "campaign" ? "campaignId" : "adGroupId"]: id, status: status === "pause" ? "PAUSED" : "ENABLED" } };
    }
    case "tiktok_ads": {
      const key = a.level === "campaign" ? "campaignId" : "adGroupId";
      if (status) return { tool: a.level === "campaign" ? "tiktok_update_campaign_status" : "tiktok_update_adgroup_status", args: { advertiserId: a.account_id, [key]: id, status: status === "pause" ? "DISABLE" : "ENABLE" } };
      return { tool: a.level === "campaign" ? "tiktok_update_campaign_budget" : "tiktok_update_adgroup_budget", args: { advertiserId: a.account_id, [key]: id, budget, ...(a.level === "adset" ? { budgetMode: lifetime ? "BUDGET_MODE_TOTAL" : "BUDGET_MODE_DAY" } : {}) } };
    }
    case "pinterest_ads": {
      const key = a.level === "campaign" ? "campaignId" : "adGroupId";
      if (status) return { tool: a.level === "campaign" ? "pinterest_update_campaign_status" : "pinterest_update_adgroup_status", args: { adAccountId: a.account_id, [key]: id, status: status === "pause" ? "PAUSED" : "ACTIVE" } };
      return { tool: a.level === "campaign" ? "pinterest_update_campaign_budget" : "pinterest_update_adgroup_budget", args: { adAccountId: a.account_id, [key]: id, dailyBudget: budget } };
    }
    case "snapchat_ads": {
      if (!status) return "Changing Snapchat budgets in bulk is not available here: ask in the conversation.";
      return { tool: "snapchat_update_status", args: { adAccountId: a.account_id, kind: a.level === "campaign" ? "campaign" : "adsquad", entityId: id, status: status === "pause" ? "PAUSED" : "ACTIVE" } };
    }
    case "linkedin_ads": {
      const kind = a.level === "campaign" ? "adCampaignGroups" : "adCampaigns";
      if (status) return { tool: "linkedin_update_entity", args: { adAccountId: a.account_id, kind, entityId: id, fields: { status: status === "pause" ? "PAUSED" : "ACTIVE" } } };
      if (a.level === "campaign") return "On LinkedIn the daily budget belongs to the campaign (level adset), not the campaign group.";
      if (!a.currency) return "The account currency is needed to change a LinkedIn budget.";
      return { tool: "linkedin_update_entity", args: { adAccountId: a.account_id, kind, entityId: id, fields: { dailyBudget: { amount: budget!.toFixed(2), currencyCode: a.currency.toUpperCase() } } } };
    }
    case "openai_ads": {
      const level = a.level === "campaign" ? "campaign" : "ad_group";
      if (status) return { tool: `openai_ads_update_${level}_status`, args: { adAccountId: a.account_id, [level === "campaign" ? "campaignId" : "adGroupId"]: id, status: status === "pause" ? "paused" : "active" } };
      if (a.level !== "campaign") return "A ChatGPT Ads ad group has no budget of its own: change its campaign's budget.";
      return { tool: "openai_ads_update_campaign_budget", args: { adAccountId: a.account_id, campaignId: id, [lifetime ? "lifetimeBudget" : "dailyBudget"]: budget } };
    }
  }
  return `This change is not available here for ${PLATFORM_LABELS[a.platform] ?? a.platform}.`;
}

function gaqlRows(response: unknown): Record<string, any>[] {
  const r = response as Record<string, any>;
  let rows: unknown = r?.data;
  if (!Array.isArray(rows)) try { rows = JSON.parse(r?.content?.[0]?.text ?? "{}").data; } catch { rows = []; }
  return Array.isArray(rows) ? rows as Record<string, any>[] : [];
}

async function googleBudgets(a: ChangeCampaignsArgs, call: Call): Promise<Record<string, GoogleBudget>> {
  if (a.platform !== "google_ads" || a.action !== "set_daily_budget" || a.level !== "campaign") return {};
  const ids = a.ids.filter((id) => /^\d+$/.test(id));
  if (!ids.length) return {};
  const rows = gaqlRows(await call("google_ads_run_gaql", { customerId: a.account_id, query: `SELECT campaign.id, campaign_budget.id, campaign_budget.explicitly_shared FROM campaign WHERE campaign.id IN (${ids.join(",")})` }));
  const out: Record<string, GoogleBudget> = Object.fromEntries(rows.filter((r) => r?.campaign?.id && r?.campaignBudget?.id).map((r) => [String(r.campaign.id), { budgetId: String(r.campaignBudget.id), shared: r.campaignBudget.explicitlyShared === true }]));
  const shared = [...new Set(Object.values(out).filter((b) => b.shared && /^\d+$/.test(b.budgetId)).map((b) => b.budgetId))];
  if (shared.length) {
    const users = gaqlRows(await call("google_ads_run_gaql", { customerId: a.account_id, query: `SELECT campaign.id, campaign.name, campaign_budget.id FROM campaign WHERE campaign_budget.id IN (${shared.join(",")}) AND campaign.status != 'REMOVED'` }));
    for (const b of Object.values(out)) if (b.shared) b.sharedWith = users.filter((u) => String(u?.campaignBudget?.id) === b.budgetId && u?.campaign?.id).map((u) => ({ id: String(u.campaign.id), name: u.campaign.name ? String(u.campaign.name) : null }));
  }
  return out;
}

async function currentBudgets(a: ChangeCampaignsArgs, call: Call): Promise<Map<string, Budget | null> | null> {
  if (!isBudget(a) || a.level === "ad" || !["meta_ads", "tiktok_ads", "google_ads"].includes(a.platform)) return null;
  if (a.platform === "google_ads" && a.level !== "campaign") return null;
  try {
    const states = await entityStatuses(call, a.platform, a.account_id, a.level, a.ids, {}, { currency: a.currency ?? null });
    if (!states.size) return null;
    return new Map(a.ids.filter((id) => states.has(id)).map((id) => [id, states.get(id)!.budget ?? null]));
  } catch { return null; }
}

async function currentStatuses(a: ChangeCampaignsArgs, call: Call): Promise<Map<string, EntityStatus> | null> {
  if (isBudget(a) || isRename(a)) return null;
  try {
    const states = await entityStatuses(call, a.platform, a.account_id, a.level, a.ids, {}, { currency: a.currency ?? null });
    if (!states.size) return null;
    return new Map(a.ids.filter((id) => states.has(id)).map((id) => [id, states.get(id)!.status]));
  } catch { return null; }
}

const budgetValue = (b: Budget | null | undefined) => !b || b.period === "unlimited" ? null : b.period === "lifetime" ? { lifetimeBudget: b.amount } : { dailyBudget: b.amount };

const after = (a: ChangeCampaignsArgs) =>
  a.action === "rename" ? null : a.action === "pause" ? { status: "paused" } : a.action === "activate" ? { status: "active" } : a.action === "set_lifetime_budget" ? { lifetimeBudget: a.lifetime_budget } : { dailyBudget: a.daily_budget };

const bound = (a: Record<string, unknown>) => ({ ...a, confirm_token: undefined, reason: undefined });

type Prepared = {
  a: ChangeCampaignsArgs;
  plans: { id: string; plan: Plan }[];
  budgets: Record<string, GoogleBudget>;
  current: Map<string, Budget | null> | null;
  statuses: Map<string, EntityStatus> | null;
  writes: Map<string, string>;
  sharedNotes: string[];
  names: Map<string, NameCheck> | null;
  convention: { clientKey: string; enforcement: string } | null;
};

const writeKey = (id: string, plan: Plan) => plan.tool === "google_ads_update_campaign_budget" ? `budget:${plan.args.budgetId}` : `item:${id}`;

async function prepare(a: ChangeCampaignsArgs, call: Call, options: { statuses?: boolean; naming?: NamingLookup } = {}): Promise<Prepared | { error: string }> {
  if (isRename(a)) return prepareRename(a, options.naming);
  const budgets = await googleBudgets(a, call);
  const current = await currentBudgets(a, call);
  const statuses = options.statuses ? await currentStatuses(a, call) : null;
  const plans = a.ids.map((id) => ({ id, plan: planFor(a, id, budgets, current ? current.get(id) : undefined) }));
  const refused = plans.find((p) => typeof p.plan === "string");
  if (refused) return { error: String(refused.plan) };
  const writes = new Map<string, string>();
  for (const { id, plan } of plans as { id: string; plan: Plan }[]) {
    const key = writeKey(id, plan);
    if (!writes.has(key)) writes.set(key, id);
  }
  const sharedNotes = Object.entries(budgets).filter(([id, b]) => a.ids.includes(id) && b.shared).map(([id, b]) => {
    const names = (b.sharedWith ?? []).map((c) => c.name ?? c.id);
    return `${a.names?.[id] ?? id} uses a shared budget: ${names.length ? `the new amount applies to ${names.length} campaign${names.length === 1 ? "" : "s"} (${names.slice(0, 8).join(", ")}${names.length > 8 ? ", and more" : ""})` : "the new amount applies to every campaign that shares it"}.`;
  });
  return { a, plans: plans as { id: string; plan: Plan }[], budgets, current, statuses, writes, sharedNotes, names: null, convention: null };
}

async function prepareRename(a: ChangeCampaignsArgs, naming?: NamingLookup): Promise<Prepared | { error: string }> {
  const wanted = a.new_names ?? {};
  const missing = a.ids.filter((id) => !wanted[id]);
  if (missing.length) return { error: `Give the new name of every item: ${missing.slice(0, 5).map((id) => a.names?.[id] ?? id).join(", ")}${missing.length > 5 ? ", and more" : ""} ${missing.length === 1 ? "has" : "have"} none. Nothing was changed.` };
  const extra = Object.keys(wanted).filter((id) => !a.ids.includes(id));
  if (extra.length) return { error: `new_names has names for IDs that are not in ids (${extra.slice(0, 5).join(", ")}). Nothing was changed.` };
  let convention: Convention | null = null;
  if (naming) {
    try { convention = await naming(a.platform, a.account_id); }
    catch (error) { return { error: error instanceof Error ? error.message.replace(/Nothing was prepared\.?$/, "Nothing was changed.") : "The client's naming convention could not be read. Nothing was changed." }; }
  }
  const names = new Map<string, NameCheck>();
  for (const id of a.ids) {
    const asked = wanted[id];
    if (!convention) { names.set(id, { name: asked, verdict: null, problems: [], asked }); continue; }
    const reading = readName(convention.naming, a.platform, NAME_LEVEL[a.level], asked);
    names.set(id, { name: reading.name, verdict: !reading.ok ? "fix" : reading.name !== asked ? "rewrite" : "follows", problems: reading.problems, asked });
  }
  const enforcement = convention?.naming.enforcement ?? "warn";
  const refused = [...names].filter(([, n]) => n.verdict === "fix");
  if (convention && enforcement === "block" && refused.length) {
    const [id, n] = refused[0];
    return { error: `${refused.length} new name${refused.length === 1 ? "" : "s"} do not follow the naming convention saved for client ${convention.clientKey}, which blocks such names: ${n.asked} (${a.names?.[id] ?? id}): ${n.problems.join(" ")} Nothing was changed.` };
  }
  const plans: { id: string; plan: Plan | string }[] = a.ids.map((id) => ({ id, plan: renamePlan(a, id, names.get(id)!.name, a.rename_details?.[id]) }));
  const refusedPlan = plans.find((p) => typeof p.plan === "string");
  if (refusedPlan) return { error: String(refusedPlan.plan) };
  return {
    a, plans: plans as { id: string; plan: Plan }[], budgets: {}, current: null, statuses: null,
    writes: new Map(a.ids.map((id) => [`item:${id}`, id])), sharedNotes: [], names,
    convention: convention ? { clientKey: convention.clientKey, enforcement } : null,
  };
}

const beforeOf = (p: Prepared, id: string) => {
  if (isBudget(p.a)) return p.current ? budgetValue(p.current.get(id)) : null;
  const status = p.statuses?.get(id);
  return status ? { status } : null;
};

function previewOf(p: Prepared) {
  const a = p.a;
  const target = a.action === "pause" ? "paused" : a.action === "activate" ? "active" : null;
  const already = target ? a.ids.filter((id) => p.statuses?.get(id) === target).map((id) => a.names?.[id] ?? id) : [];
  const alreadyNote = already.length ? [`Already ${target}: ${already.slice(0, 8).join(", ")}${already.length > 8 ? ", and more" : ""}. Applying changes nothing for ${already.length === 1 ? "it" : "them"}.`] : [];
  return {
    platform: a.platform,
    platformLabel: PLATFORM_LABELS[a.platform] ?? a.platform,
    accountId: a.account_id,
    action: a.action,
    level: a.level,
    currency: a.currency ?? null,
    items: a.ids.map((id) => {
      const renamed = p.names?.get(id);
      if (renamed) return { id, name: a.names?.[id] ?? null, before: a.names?.[id] ? { name: a.names[id] } : null, after: { name: renamed.name },
        ...(renamed.verdict ? { naming: { verdict: renamed.verdict, ...(renamed.problems.length ? { problems: renamed.problems } : {}), ...(renamed.name !== renamed.asked ? { asked: renamed.asked } : {}) } } : {}) };
      return { id, name: a.names?.[id] ?? null, before: beforeOf(p, id), after: after(a),
        ...(p.budgets[id]?.shared ? { sharedWith: p.budgets[id].sharedWith ?? [] } : {}) };
    }),
    ...(p.names ? { convention: p.convention ? { clientKey: p.convention.clientKey, enforcement: p.convention.enforcement } : null } : {}),
    warnings: [
      ...(a.action === "activate" ? ["Reactivating starts delivery and spend again."]
        : a.action === "set_daily_budget" ? ["A new budget applies from now and can change spend today.", ...[...new Set(p.sharedNotes)]]
        : a.action === "set_lifetime_budget" ? ["A new lifetime budget changes how fast the rest of it is spent, from now."] : []),
      ...alreadyNote,
      ...(p.names ? renameNotes(p) : []),
    ],
  };
}

function renameNotes(p: Prepared): string[] {
  const a = p.a, names = [...p.names!];
  const list = (ids: string[]) => `${ids.slice(0, 8).join(", ")}${ids.length > 8 ? ", and more" : ""}`;
  const fix = names.filter(([, n]) => n.verdict === "fix").map(([, n]) => n.asked);
  const rewrite = names.filter(([, n]) => n.verdict === "rewrite").map(([, n]) => `${n.asked} → ${n.name}`);
  const same = a.ids.filter((id) => a.names?.[id] && a.names[id] === p.names!.get(id)!.name).map((id) => a.names![id]);
  const unknown = a.ids.filter((id) => !a.names?.[id]).length;
  return [
    ...(!p.convention ? ["No naming convention is saved for this account: the new names are not checked against one."] : []),
    ...(fix.length ? [`${fix.length} new name${fix.length === 1 ? " does" : "s do"} not follow the client's naming convention (warn only): ${list(fix)}.`] : []),
    ...(rewrite.length ? [`Old writings are written in the convention's current form: ${list(rewrite)}.`] : []),
    ...(same.length ? [`Already named so: ${list(same)}. Renaming changes nothing for ${same.length === 1 ? "it" : "them"}.`] : []),
    ...(unknown ? [`The current name of ${unknown} item${unknown === 1 ? " was" : "s were"} not given: the preview cannot show it.`] : []),
    "Renaming changes the names only: delivery, budgets and results are untouched.",
  ];
}

type ItemResult = { id: string; ok: boolean; error: string | null };

async function applyPrepared(p: Prepared, call: Call, reason?: string): Promise<ItemResult[]> {
  const results: ItemResult[] = [];
  const done = new Map<string, { ok: boolean; error: string | null }>();
  for (const { id, plan } of p.plans) {
    const key = writeKey(id, plan);
    if (p.writes.get(key) !== id) { const first = done.get(key); if (first) { results.push({ id, ...first }); continue; } }
    try {
      const response = await call(plan.tool, { ...plan.args, confirm: true, ...(reason ? { reason } : {}) }) as Record<string, unknown>;
      const failed = response && (response.isError === true || response.error);
      const outcome = { ok: !failed, error: failed ? String((response.error as string) ?? "The platform refused this change.") : null };
      done.set(key, outcome); results.push({ id, ...outcome });
    } catch (error) {
      const outcome = { ok: false, error: error instanceof Error ? error.message.slice(0, 300) : "The platform refused this change." };
      done.set(key, outcome); results.push({ id, ...outcome });
    }
  }
  return results;
}

export async function changeCampaigns(raw: Record<string, unknown>, deps: { env: Env; account: BoundAccount; call: Call; writes: boolean; naming?: NamingLookup }) {
  if (raw && typeof raw === "object" && "changes" in raw) return changeCampaignsBatch(raw, deps);
  const parsed = changeCampaignsArgs.safeParse(raw);
  if (!parsed.success) return { error: `Invalid request: ${parsed.error.issues.map((i) => i.message).join(" ")}` };
  const a = parsed.data;
  if (!deps.writes) return { error: "Your current plan or role cannot change campaigns. Nothing was changed." };
  const prepared = await prepare(a, deps.call, { naming: deps.naming });
  if ("error" in prepared) return prepared;

  if (!a.confirm_token) {
    const confirmToken = await sealRequestState(deps.env, deps.account, "change_campaigns", bound(a), { ids: a.ids });
    return {
      preview: {
        preview: true,
        ...previewOf(prepared),
        confirmToken,
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        nextAction: "Show this preview and apply it only after the person confirms, by calling change_campaigns again with the same arguments and confirm_token.",
      },
    };
  }

  const state = await openRequestState(deps.env, deps.account, "change_campaigns", bound(a), a.confirm_token);
  if (!state) return { error: "This preview expired or changed. Preview again before confirming. Nothing was changed." };
  const results = await applyPrepared(prepared, deps.call, a.reason);
  return { applied: { applied: true, platform: a.platform, action: a.action, level: a.level, results, ...(prepared.names ? { names: Object.fromEntries([...prepared.names].map(([id, n]) => [id, n.name])) } : {}) } };
}

export const MAX_CHANGES = 12;
const changeItem = changeCampaignsArgs.omit({ workspace_id: true, confirm_token: true, reason: true });
export const changeCampaignsBatchArgs = z.object({
  workspace_id: changeCampaignsArgs.shape.workspace_id,
  changes: z.array(changeItem).min(1).max(MAX_CHANGES).describe(`The changes, at most ${MAX_CHANGES}: each one platform, account, level, action and value, as change_campaigns takes them.`),
  reason: changeCampaignsArgs.shape.reason,
  confirm_token: changeCampaignsArgs.shape.confirm_token,
}).strict();
export type ChangeCampaignsBatchArgs = z.infer<typeof changeCampaignsBatchArgs>;

function dailyTotals(prepared: Prepared[]) {
  const sums = new Map<string, { before: number; after: number; complete: boolean }>();
  for (const p of prepared) {
    if (p.a.action !== "set_daily_budget") continue;
    const currency = (p.a.currency ?? "").toUpperCase() || "unknown";
    const sum = sums.get(currency) ?? { before: 0, after: 0, complete: true };
    for (const id of p.a.ids) {
      const before = beforeOf(p, id) as { dailyBudget?: number } | null;
      if (typeof before?.dailyBudget !== "number") sum.complete = false;
      else sum.before += before.dailyBudget;
      sum.after += p.a.daily_budget ?? 0;
    }
    sums.set(currency, sum);
  }
  return [...sums].filter(([, s]) => s.complete).map(([currency, s]) => ({ currency: currency === "unknown" ? null : currency, before: round2(s.before), after: round2(s.after) }));
}

function largestIncrease(prepared: Prepared[]) {
  let best: { id: string; name: string | null; percent: number } | null = null;
  for (const p of prepared) {
    if (!isBudget(p.a)) continue;
    const next = p.a.action === "set_lifetime_budget" ? p.a.lifetime_budget : p.a.daily_budget;
    for (const id of p.a.ids) {
      const before = beforeOf(p, id) as { dailyBudget?: number; lifetimeBudget?: number } | null;
      const was = before?.dailyBudget ?? before?.lifetimeBudget;
      if (!was || !next || next <= was) continue;
      const percent = Math.round(((next - was) / was) * 1000) / 10;
      if (!best || percent > best.percent) best = { id, name: p.a.names?.[id] ?? null, percent };
    }
  }
  return best;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

async function changeCampaignsBatch(raw: Record<string, unknown>, deps: { env: Env; account: BoundAccount; call: Call; writes: boolean; naming?: NamingLookup }) {
  const parsed = changeCampaignsBatchArgs.safeParse(raw);
  if (!parsed.success) return { error: `Invalid request: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" ")}` };
  const b = parsed.data;
  if (!deps.writes) return { error: "Your current plan or role cannot change campaigns. Nothing was changed." };
  const total = b.changes.reduce((n, c) => n + c.ids.length, 0);
  if (total > MAX_ITEMS) return { error: `At most ${MAX_ITEMS} items in one preview; this batch has ${total}. Split it. Nothing was changed.` };
  const seen = new Map<string, number>();
  for (const [index, c] of b.changes.entries()) for (const id of c.ids) {
    const key = `${c.platform}:${c.account_id}:${id}`;
    if (seen.has(key)) return { error: `${c.names?.[id] ?? id} is in changes ${seen.get(key)! + 1} and ${index + 1}: keep one change per item. Nothing was changed.` };
    seen.set(key, index);
  }

  const prepared: Prepared[] = [];
  for (const [index, c] of b.changes.entries()) {
    const p = await prepare({ ...c, workspace_id: b.workspace_id } as ChangeCampaignsArgs, deps.call, { statuses: true, naming: deps.naming });
    if ("error" in p) return { error: `Change ${index + 1} (${PLATFORM_LABELS[c.platform] ?? c.platform}, ${c.action.replace(/_/g, " ")}): ${p.error}` };
    prepared.push(p);
  }

  if (!b.confirm_token) {
    const confirmToken = await sealRequestState(deps.env, deps.account, "change_campaigns_batch", bound(b), { count: total });
    const changes = prepared.map(previewOf);
    return {
      preview: {
        preview: true,
        batch: true,
        count: total,
        changes,
        dailyTotals: dailyTotals(prepared),
        largestIncrease: largestIncrease(prepared),
        warnings: [...new Set(changes.flatMap((c) => c.warnings))],
        confirmToken,
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        nextAction: "Show every change of this preview in one message and apply them only after the person confirms, by calling change_campaigns again with the same changes and confirm_token.",
      },
    };
  }

  const state = await openRequestState(deps.env, deps.account, "change_campaigns_batch", bound(b), b.confirm_token);
  if (!state) return { error: "This preview expired or changed. Preview again before confirming. Nothing was changed." };
  const changes = [];
  for (const p of prepared) {
    changes.push({ platform: p.a.platform, accountId: p.a.account_id, action: p.a.action, level: p.a.level, results: await applyPrepared(p, deps.call, b.reason) });
  }
  const results = changes.flatMap((c) => c.results);
  return { applied: { applied: true, batch: true, count: results.length, ok: results.filter((r) => r.ok).length, changes } };
}

const ONE_CHANGE_PLATFORMS = new Set(["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads"]);
export const ONE_CHANGE_DESCRIPTION = "Pause, reactivate or set the daily budget of up to 20 campaigns or ad sets, or pause and reactivate ads, of one selected account (Meta, Google Ads status only, TikTok, Pinterest). Always two calls: without confirm_token it only returns a preview and a confirm token; show it, and call again with the same arguments and confirm_token only after the person confirms. The token expires and is bound to these exact arguments.";
export function oneChangeTool<T extends { name: string; description?: string; inputSchema?: unknown }>(tool: T): T {
  if (tool.name !== "change_campaigns") return tool;
  const schema = tool.inputSchema as { type?: unknown; properties?: Record<string, unknown>; additionalProperties?: unknown } | undefined;
  if (!schema?.properties) return tool;
  const properties = Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== "changes" && key !== "reason" && key !== "new_names" && key !== "rename_details")
    .map(([key, value]) => {
      const values = value && typeof value === "object" ? (value as { enum?: unknown[] }).enum : undefined;
      if (!Array.isArray(values)) return [key, value];
      if (key === "action") return [key, { ...(value as object), enum: values.filter((e) => e !== "rename") }];
      if (key === "platform") return [key, { ...(value as object), enum: values.filter((e) => ONE_CHANGE_PLATFORMS.has(String(e))) }];
      return [key, value];
    }));
  return { ...tool, description: ONE_CHANGE_DESCRIPTION, inputSchema: { type: schema.type, properties, required: ["platform", "account_id", "level", "ids", "action"], additionalProperties: schema.additionalProperties } };
}

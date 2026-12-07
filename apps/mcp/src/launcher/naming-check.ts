import type { PlanNaming } from "../media-plan/document";
import { builtInToken, type NameLevel } from "../media-plan/naming";
import { NAME_LIMITS } from "../media-plan/translate";
import type { LaunchPlan, Target } from "./schema";

export type Convention = { clientKey: string; naming: PlanNaming };
type Found = { target: Target; stepId: string; level: NameLevel; pointer: string[]; name: string };

const NAME_FIELDS: Record<string, { level: NameLevel; paths: string[] }> = {
  meta_create_campaign: { level: "campaign", paths: ["name"] },
  meta_create_adset: { level: "adSet", paths: ["name"] },
  meta_create_ad: { level: "ad", paths: ["name"] },
  tiktok_create_campaign: { level: "campaign", paths: ["name"] },
  tiktok_create_campaign_advanced: { level: "campaign", paths: ["configuration/campaign_name"] },
  tiktok_create_smart_plus_campaign: { level: "campaign", paths: ["configuration/campaign_name"] },
  tiktok_create_adgroup: { level: "adSet", paths: ["configuration/adgroup_name"] },
  tiktok_create_smart_plus_adgroup: { level: "adSet", paths: ["configuration/adgroup_name"] },
  tiktok_create_ads: { level: "ad", paths: ["configuration/creatives/N/ad_name"] },
  tiktok_create_smart_plus_ad: { level: "ad", paths: ["configuration/ad_name"] },
  tiktok_create_smart_creative_ads: { level: "ad", paths: ["configuration/common_material/ad_name"] },
  google_ads_create_campaign: { level: "campaign", paths: ["name"] },
  bing_create_campaign: { level: "campaign", paths: ["data/Name"] },
  bing_create_ad_group: { level: "adSet", paths: ["data/Name"] },
  bing_create_asset_group: { level: "adSet", paths: ["data/Name"] },
  pinterest_create_campaign: { level: "campaign", paths: ["name"] },
  pinterest_create_adgroup: { level: "adSet", paths: ["configuration/name"] },
  pinterest_create_ad: { level: "ad", paths: ["configuration/name"] },
  snapchat_create_campaign: { level: "campaign", paths: ["spec/name"] },
  snapchat_create_adsquad: { level: "adSet", paths: ["spec/name"] },
  snapchat_create_ad: { level: "ad", paths: ["spec/name"] },
  reddit_create_campaign: { level: "campaign", paths: ["data/name"] },
  reddit_create_ad_group: { level: "adSet", paths: ["data/name"] },
  reddit_create_ad: { level: "ad", paths: ["data/name"] },
  x_ads_create_campaign: { level: "campaign", paths: ["name"] },
  x_ads_create_line_item: { level: "adSet", paths: ["name"] },
  openai_ads_create_campaign: { level: "campaign", paths: ["body/name"] },
  openai_ads_create_ad_group: { level: "adSet", paths: ["body/name"] },
  openai_ads_create_ad: { level: "ad", paths: ["body/name"] },
  linkedin_create_campaign_group: { level: "campaign", paths: ["name"] },
  linkedin_create_campaign: { level: "adSet", paths: ["name"] },
  linkedin_create_media_ad: { level: "ad", paths: ["name"] },
  linkedin_create_text_ad: { level: "ad", paths: ["name"] },
  linkedin_duplicate_ad: { level: "ad", paths: ["name"] },
  ...Object.fromEntries(([
    ["campaign", ["meta", "tiktok", "google_ads", "bing", "pinterest", "snapchat", "reddit", "x_ads", "openai_ads", "amazon_ads", "apple_ads"].map(p => `${p}_rename_campaign`).concat("linkedin_rename_campaign_group")],
    ["adSet", ["meta_rename_adset", "tiktok_rename_adgroup", "google_ads_rename_adgroup", "google_ads_rename_asset_group", "bing_rename_ad_group", "pinterest_rename_adgroup", "snapchat_rename_adsquad", "reddit_rename_ad_group", "x_ads_rename_line_item", "openai_ads_rename_ad_group", "amazon_ads_rename_ad_group", "apple_ads_rename_adgroup", "linkedin_rename_campaign"]],
    ["ad", ["meta", "tiktok", "pinterest", "snapchat", "reddit", "openai_ads", "amazon_ads", "apple_ads", "linkedin"].map(p => `${p}_rename_ad`)],
  ] as [NameLevel, string[]][]).flatMap(([level, tools]) => tools.map(tool => [tool, { level, paths: ["name"] }]))),
};
const GOOGLE_OPERATIONS: Record<string, { level: NameLevel; path: string[] }> = {
  campaignOperation: { level: "campaign", path: ["create", "name"] },
  adGroupOperation: { level: "adSet", path: ["create", "name"] },
  assetGroupOperation: { level: "adSet", path: ["create", "name"] },
  adGroupAdOperation: { level: "ad", path: ["create", "ad", "name"] },
};
const PLATFORM_LIMITS: Record<string, Partial<Record<NameLevel, number>>> = NAME_LIMITS;

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
function expand(value: unknown, parts: string[], at: string[] = []): { pointer: string[]; value: unknown }[] {
  if (!parts.length) return [{ pointer: at, value }];
  const [head, ...rest] = parts;
  if (head === "N") return Array.isArray(value) ? value.flatMap((v, i) => expand(v, rest, [...at, String(i)])) : [];
  return isObject(value) && head in value ? expand(value[head], rest, [...at, head]) : [];
}

export function namesOf(plan: LaunchPlan): Found[] {
  const out: Found[] = [];
  for (const target of plan.targets) for (const step of target.steps) {
    const args = step.arguments as Record<string, unknown>;
    if (step.tool === "google_ads_apply_plan") {
      (Array.isArray(args.operations) ? args.operations : []).forEach((op, i) => {
        const spec = isObject(op) && typeof op.kind === "string" ? GOOGLE_OPERATIONS[op.kind] : undefined;
        if (!spec) return;
        for (const { pointer, value } of expand(op, spec.path)) if (typeof value === "string") out.push({ target, stepId: step.id, level: spec.level, pointer: ["operations", String(i), ...pointer], name: value });
      });
      continue;
    }
    const spec = NAME_FIELDS[step.tool];
    if (!spec) continue;
    for (const path of spec.paths) for (const { pointer, value } of expand(args, path.split("/"))) if (typeof value === "string") out.push({ target, stepId: step.id, level: spec.level, pointer, name: value });
  }
  return out;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const anyOf = (values: string[]) => `(?:${[...values].sort((a, b) => b.length - a.length).map(esc).join("|")})`;
const CODE_TOKENS: Record<string, string> = { platformCode: "platform", objectiveCode: "objective", campaignTypeCode: "campaignType", matchTypeCode: "matchType", budgetLevelCode: "budgetLevel", buyingTypeCode: "buyingType", optimizationCode: "optimization", placementCode: "placement", formatCode: "format", mediaCode: "media" };
const ALWAYS = new Set(["market", "country", "platformCode", "objectiveCode"]);

export function fieldRequired(naming: PlanNaming, platform: string, key: string) {
  const spec = naming.fields?.[key];
  if (spec?.optional) return false;
  return Boolean(spec?.required || spec?.requiredOn?.includes(platform as never) || ALWAYS.has(key) || (!spec && !builtInToken(key)));
}

type Slot = { pattern: string; required: boolean };

function shapeOf(name: string, sep: string, parts: number, required: number, keeps: boolean) {
  const count = name.split(sep).length;
  if (count === 1 && required > 1) return `: it holds no separator "${sep}", where the template has ${parts} parts and ${required} required`;
  if (count < required) return `: it has ${count} parts, where the template requires ${required} of its ${parts}`;
  if (!keeps && count > parts) return `: it has ${count} parts, where the template has ${parts}`;
  const blank = name.split(sep).find(part => /\s/.test(part.trim()));
  if (blank) return `: "${blank.trim()}" holds a blank, which no part of a name holds`;
  return "";
}
export type Reading = { ok: boolean; name: string; problems: string[]; aliases: string[]; values?: Record<string, string> };

export function readName(naming: PlanNaming, platform: string, level: NameLevel, name: string): Reading {
  const template = naming.byPlatform?.[platform as never]?.[level] ?? naming[level];
  const sep = naming.separator ?? "_";
  const free = sep.length === 1 && sep.trim() ? `[^${esc(sep)}\\s]+` : `(?:(?!${esc(sep)})\\S)+`;
  const fields = naming.fields ?? {};
  const groups: string[] = [];
  let keeps = false;
  const slots: Slot[] = template.split(sep).filter(s => s !== "").map(segment => {
    let required = false, any = false, last = 0, pattern = "";
    segment.replace(/\{([a-zA-Z0-9_.]+)(?::([A-Z]+))?\}/g, (m, token: string, fmt: string | undefined, at: number) => {
      pattern += esc(segment.slice(last, at)); last = at + m.length; any = true;
      if (token.startsWith("custom.")) { pattern += esc(naming.custom?.[token.slice(7)] ?? ""); required = true; return m; }
      const key = token.replace(/^attr\./, ""), spec = fields[key];
      const dict = CODE_TOKENS[key] ? naming.codes?.[CODE_TOKENS[key]] : undefined;
      const listed = spec ? [...new Set([...(spec.values ?? []), ...Object.values(spec.valuesBy ?? {}).flat(), ...Object.keys(spec.aliases ?? {})])] : [];
      keeps ||= Boolean(spec?.keepSeparator);
      const body = spec?.keepSeparator ? (/\s/.test(sep) ? `\\S+?(?:${esc(sep)}\\S+?)*` : "\\S+?")
        : listed.length ? anyOf(listed)
        : key === "platformCode" ? esc(naming.codes?.platform?.[platform] ?? platform.toUpperCase())
        : dict && Object.keys(dict).length ? anyOf(Object.values(dict))
        : (key === "start" || key === "end") && fmt ? `\\d{${fmt.length}}`
        : free;
      pattern += `(?<g${groups.length}>${body})`; groups.push(key);
      required ||= fieldRequired(naming, platform, key);
      return m;
    });
    pattern += esc(segment.slice(last));
    return { pattern, required: required || !any };
  });
  const placeholder = naming.placeholder ? esc(naming.placeholder) : undefined;
  const firstRequired = Math.max(0, slots.findIndex(s => s.required));
  let body = "";
  slots.forEach((slot, i) => {
    const p = placeholder && !slot.required ? `(?:${slot.pattern}|${placeholder})` : slot.pattern;
    const optional = !slot.required && !placeholder && i !== firstRequired;
    if (i < firstRequired) body += optional ? `(?:${p}${esc(sep)})?` : `${p}${esc(sep)}`;
    else if (i === firstRequired) body += p;
    else body += optional ? `(?:${esc(sep)}${p})?` : `${esc(sep)}${p}`;
  });
  const problems: string[] = [], aliases: string[] = [];
  const limit = Math.min(naming.maxLength ?? Infinity, PLATFORM_LIMITS[platform]?.[level] ?? Infinity);
  const match = name.match(new RegExp(`^${body}$`, naming.case === "keep" ? "d" : "di"));
  let written = name;
  let found: Record<string, string> | undefined;
  if (!match) problems.push(`"${name}" does not follow the template ${template}${shapeOf(name, sep, slots.length, slots.filter(s => s.required).length, keeps)}`);
  else {
    const values: Record<string, string> = {};
    found = values;
    groups.forEach((key, i) => { const v = match.groups?.[`g${i}`]; if (v !== undefined) values[key] = v; });
    const spans = groups.map((key, i) => ({ key, span: match.indices?.groups?.[`g${i}`] })).filter(x => x.span && fields[x.key]?.aliases?.[values[x.key]]);
    for (const { key, span } of spans.reverse()) {
      const current = fields[key].aliases![values[key]];
      aliases.push(`${key} "${values[key]}" is an old writing: "${current}" is written`);
      written = written.slice(0, span![0]) + current + written.slice(span![1]);
      values[key] = current;
    }
    const same = (a: string, b: string) => naming.case === "keep" ? a === b : a.toLowerCase() === b.toLowerCase();
    for (const [key, v] of Object.entries(values)) {
      const spec = fields[key];
      if (!spec) continue;
      const parent = spec.dependsOn ? values[spec.dependsOn] : undefined;
      const by = parent !== undefined ? Object.entries(spec.valuesBy ?? {}).find(([k]) => same(k, parent))?.[1] : undefined;
      const allowed = by ?? spec.values;
      if (allowed && !allowed.some(a => same(a, v))) problems.push(`${key} "${v}" is not a value of the convention${by ? ` for ${spec.dependsOn} ${parent}` : ""}`);
      if (spec.maxLength && v.length > spec.maxLength) problems.push(`${key} "${v}" is longer than its ${spec.maxLength} characters`);
    }
  }
  if (written.length > limit) problems.push(`"${written}" has ${written.length} characters, at most ${limit}`);
  return { ok: !problems.length, name: written, problems, aliases, ...(found ? { values: found } : {}) };
}

const setAt = (root: Record<string, unknown>, pointer: string[], value: string) => {
  let node = root as Record<string, unknown>;
  for (const key of pointer.slice(0, -1)) node = node[key] as Record<string, unknown>;
  node[pointer[pointer.length - 1]] = value;
};

export function applyConvention(plan: LaunchPlan, conventionOf: (target: Target) => Convention | null, kept: (name: string) => boolean = () => false) {
  const out = structuredClone(plan);
  const refused: string[] = [], notes: string[] = [];
  const provenance = { ...(out.provenance ?? {}) };
  for (const found of namesOf(out)) {
    const convention = conventionOf(found.target);
    if (!convention) continue;
    const reading = readName(convention.naming, found.target.platform, found.level, found.name);
    const step = found.target.steps.find(s => s.id === found.stepId)!;
    if (reading.name !== found.name) {
      setAt(step.arguments as Record<string, unknown>, found.pointer, reading.name);
      provenance[`${found.target.id}/${found.stepId}/${found.pointer.join("/")}`] = { source: "client_settings", reference: `Naming convention of ${convention.clientKey}: ${reading.aliases.join("; ")}`.slice(0, 300) };
    }
    if (reading.ok) continue;
    const line = `${found.target.platform} ${found.level === "adSet" ? "ad set" : found.level}: ${reading.problems.join("; ")}`;
    if (convention.naming.enforcement === "block" && !kept(found.name)) { refused.push(line); continue; }
    notes.push(line);
    provenance[`${found.target.id}/${found.stepId}/${found.pointer.join("/")}`] = { source: "client_settings", reference: `Outside the naming convention of ${convention.clientKey}: ${reading.problems.join("; ")}`.slice(0, 300) };
  }
  if (Object.keys(provenance).length) out.provenance = provenance;
  return { plan: out, refused, notes, client: [...new Set(namesOf(out).map(f => conventionOf(f.target)?.clientKey).filter(Boolean))].join(", ") };
}

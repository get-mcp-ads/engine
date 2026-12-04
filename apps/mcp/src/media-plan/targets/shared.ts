import type { z } from "zod";
import type { planSchema } from "../../launcher/schema";
import type { PlanDocument, PlanLine } from "../document";
type CreativeFile = NonNullable<PlanDocument["creatives"][number]["files"]>[number];
import type { AdSetPlan, CampaignPlan, Issue } from "../translate";
import type { CopyBuild } from "../copies";

export type LaunchPlanInput = z.input<typeof planSchema>;
export type Step = LaunchPlanInput["targets"][number]["steps"][number];
export type Target = LaunchPlanInput["targets"][number];
export type Asset = NonNullable<LaunchPlanInput["assets"]>[number];
export type Group = NonNullable<LaunchPlanInput["creativeGroups"]>[number];
export type Field = NonNullable<NonNullable<LaunchPlanInput["requirements"]>["fields"]>[number];
export type ResolvedAccount = { accountRef: string; platform: string; accountId: string; currency: string };

export type Built = {
  steps: Step[]; fields: Field[]; groups: Group[];
  provenance: Record<string, { source: "user" | "client_settings" | "provider" | "proposal"; reference?: string }>;
  daily: number; lifetime: boolean; ads: number; issues: Issue[];
  formats?: Target["formats"];
  adSets?: number;
};
export type BuildContext = { doc: PlanDocument; campaigns: CampaignPlan[]; account: ResolvedAccount; targetId: string; assets: Map<string, Asset>; refText: string; planId?: string; copies?: Map<string, CopyBuild> };

export type PlatformTarget = {
  platform: string;
  tag: string;
  label: string;
  objective(objective: string, line: PlanLine): string | null;
  minDaily?: number;
  noAgeTargeting?: true;
  build(ctx: BuildContext): Built;
};

export type FilePick = { assetId: string; asset: Asset; kind: "image" | "video"; native: boolean };

export const key = (s: string) => (/^[a-zA-Z]/.test(s) ? s : `k${s}`).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
export const ref = (step: string, path: string, sample: string = "1") => ({ $ref: `${step}#${path}`, sample });
export const newBuilt = (): Built => ({ steps: [], fields: [], groups: [], provenance: {}, daily: 0, lifetime: false, ads: 0, issues: [] });

export const accountTag = (platform: string, accountId: string) => { let h = 0x811c9dc5; for (const ch of `${platform}:${accountId}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0; return h.toString(36); };

const PREFERRED: Record<string, string[]> = {
  meta_ads: ["4:5", "1:1"], tiktok_ads: ["9:16"], snapchat_ads: ["9:16"], pinterest_ads: ["2:3", "9:16", "1:1"],
  reddit_ads: ["1:1", "4:5"], x_ads: ["1:1", "16:9", "1.91:1"], google_ads: ["1.91:1", "1:1"], bing_ads: ["1.91:1", "1:1"], openai_ads: ["1:1"],
};
export function pickFile(doc: PlanDocument, creativeId: string, role: "main" | "cover", platform: string, accountId: string, assets: Map<string, Asset>, file?: CreativeFile): FilePick | null {
  const cr = doc.creatives.find(c => c.id === creativeId);
  const rank = (f: CreativeFile) => { const i = (PREFERRED[platform] ?? []).indexOf(f.ratio?.replace(/x/i, ":").replace(/-/g, ".") ?? ""); return i < 0 ? 99 : i; };
  const files = (cr?.files ?? []).filter(f => (f.role ?? "main") === role).map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).map(x => x.f);
  const f = file && (file.mediaId || file.native?.platform === platform && file.native.accountId === accountId) ? file
    : file ? null : files.find(x => x.native?.platform === platform && x.native.accountId === accountId) ?? files.find(x => x.mediaId);
  if (!cr || !f) return null;
  const id = key(`${role === "cover" ? "cv" : "m"}_${f.native ? `${accountTag(f.native.platform, f.native.accountId)}_${f.native.id}` : f.mediaId!.slice(0, 18)}`);
  const asset: Asset = f.native
    ? { id, name: f.name ?? `${cr.name}${role === "cover" ? " cover" : ""}`, mimeType: f.mimeType, native: { platform: f.native.platform, accountId: f.native.accountId, kind: f.kind, id: f.native.id } }
    : { id, name: f.name ?? `${cr.name}${role === "cover" ? " cover" : ""}`, mimeType: f.mimeType, mediaId: f.mediaId! };
  if (!assets.has(id)) assets.set(id, asset);
  return { assetId: id, asset, kind: f.kind, native: !!f.native };
}

export function copyOf(doc: PlanDocument, creativeId: string, language: string) {
  const cr = doc.creatives.find(c => c.id === creativeId);
  return cr?.copy.find(x => x.language === language) ?? (cr?.copy.length === 1 ? cr.copy[0] : undefined);
}

export function identityOf(doc: PlanDocument, lineId: string, platform: string, accountRef: string) {
  const line = doc.lines.find(l => l.id === lineId);
  const brand = doc.brands.find(b => b.id === line?.brandId);
  return { brand, line, identity: brand?.identities.find(i => i.platform === platform && (!i.accountRef || i.accountRef === accountRef)) };
}

export function oneDaily(doc: PlanDocument, s: AdSetPlan): number | null {
  const b = s.budget;
  if (!b || b.mode !== "daily" || !b.schedule.length) return null;
  if (new Set(b.schedule.map(x => x.dailyBudget)).size === 1) return b.schedule[0].dailyBudget;
  const line = doc.lines.find(l => l.id === s.lineId);
  if (line?.budget.period !== "monthly" || line.budget.splits?.length) return null;
  const days = b.schedule.reduce((n, x) => n + x.activeDays, 0);
  const total = b.schedule.reduce((t, x) => t + x.dailyBudget * x.activeDays, 0) + b.remainder;
  return days ? Math.floor((total / days) * 100 + 1e-7) / 100 : null;
}
export function budgetOf(doc: PlanDocument, s: AdSetPlan): { daily: number } | { lifetime: number; paced?: true } | null {
  const b = s.budget;
  if (!b) return null;
  if (b.mode === "lifetime") return { lifetime: b.lifetimeBudget };
  const daily = oneDaily(doc, s);
  if (daily != null) return { daily };
  return { lifetime: Math.round((b.schedule.reduce((t, x) => t + x.dailyBudget * x.activeDays, 0) + b.remainder) * 100) / 100, paced: true };
}
export const pacedWarning = (s: AdSetPlan): Issue => ({ code: "PACING_NOT_APPLIED", blocking: false, lineId: s.lineId, message: `${s.name}: the plan weights this line by period; it is created with its total as a lifetime budget, and the platform paces it.` });
export const pacedMessage = (name: string) => `${name}: the plan paces this line by period (flight weights or splits), and one daily budget cannot carry it. Give the line a lifetime budget, or one line per period.`;

export const notPrepared = (label: string) => (ctx: BuildContext): Built => {
  const out = newBuilt();
  for (const c of ctx.campaigns) for (const lineId of c.lineIds) out.issues.push({ code: "PLATFORM_NOT_PREPARED", blocking: true, lineId, message: `${label} lines are not prepared from a media plan yet.` });
  return out;
};

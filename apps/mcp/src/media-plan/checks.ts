import type { PlanDocument, PlanQuestion } from "./document";
import { sameLine } from "./cells";
import { convert, flightTotal, inPlanBasis, lineDates, netAmount, type AccountFacts, type Translation } from "./translate";

export type WorkspaceAccount = { platform: string; accountId: string; accountName?: string; currency?: string };
const round2 = (n: number) => Math.round(n * 100) / 100;
const label = (p: string) => ({ meta_ads: "Meta", tiktok_ads: "TikTok", google_ads: "Google Ads", snapchat_ads: "Snapchat", pinterest_ads: "Pinterest", linkedin_ads: "LinkedIn", reddit_ads: "Reddit", bing_ads: "Microsoft Ads", x_ads: "X", openai_ads: "ChatGPT Ads", amazon_ads: "Amazon Ads", apple_ads: "Apple Ads", rtb_house: "RTB House" } as Record<string, string>)[p] ?? p;
export const platformLabel = label;

export function matchAccounts(doc: PlanDocument, workspace: WorkspaceAccount[]) {
  return doc.accounts.map(a => {
    const same = workspace.filter(w => w.platform === a.platform);
    const exact = same.find(w => w.accountId === a.accountId || w.accountId === `act_${a.accountId}` || `act_${w.accountId}` === a.accountId);
    if (exact) return { ref: a.id, platform: a.platform, planAccountId: a.accountId, planName: a.accountName, match: exact, how: "exact" as const, candidates: same };
    return { ref: a.id, platform: a.platform, planAccountId: a.accountId, planName: a.accountName, match: null, how: same.length ? "choose" as const : "none" as const, candidates: same };
  });
}

export function accountQuestions(doc: PlanDocument, matches: ReturnType<typeof matchAccounts>, used: Set<string>): PlanQuestion[] {
  return matches.filter(m => !m.match && used.has(m.ref)).map(m => ({
    id: `q-account-${m.ref}`.slice(0, 64), kind: m.how === "none" ? "missing" as const : "ambiguous" as const,
    entity: { kind: "account" as const, id: m.ref }, field: "accountId",
    message: m.how === "none" ? `No ${label(m.platform)} account is selected in this workspace for plan account ${m.planName ?? m.ref}.` : `Which ${label(m.platform)} account runs plan account ${m.planName ?? m.ref}${m.planAccountId ? ` (${m.planAccountId} in the file)` : ""}?`,
    options: m.candidates.slice(0, 8).map(c => ({ value: c.accountId, label: `${c.accountName ?? c.accountId} (${c.accountId})`, source: "provider" as const })),
    blocking: true, status: "open" as const,
  }));
}

export type Reason = { code: string; message: string; questionId?: string };
export function summarize(doc: PlanDocument, translation: Translation, facts: AccountFacts[], extra: Map<string, Reason[]> = new Map(), warnings: { code: string; message: string; lineId?: string; lineIds?: string[] }[] = []) {
  const currency = doc.frame.currency;
  const byPlatform: Record<string, { platform: string; label: string; lines: number; budget: number; campaigns: number; adSets: number; ads: number; ready: number; blocked: number }> = {};
  const byMarket: Record<string, number> = {}, byFlight: Record<string, number> = {};
  let planned = 0, stated = 0, unconverted = 0;
  const blocked = new Map<string, Reason[]>();
  const add = (id: string, r: Reason) => { const xs = blocked.get(id) ?? []; if (!xs.some(x => x.code === r.code && x.message === r.message)) blocked.set(id, [...xs, r]); };
  for (const c of translation.campaigns) for (const i of c.issues) if (i.blocking) for (const id of i.lineId ? [i.lineId] : i.lineIds ?? []) add(id, { code: i.code, message: i.message });
  for (const q of doc.questions) if (q.blocking && q.status === "open") for (const asked of q.entity.kind === "line" ? [q.entity.id] : q.relatedIds ?? []) for (const id of doc.lines.filter(l => sameLine(asked, l)).map(l => l.id)) add(id, { code: "QUESTION", message: q.message, questionId: q.id });
  for (const [id, rs] of extra) for (const r of rs) add(id, r);
  const lines = doc.lines.map(line => {
    const net = netAmount(doc, line);
    const conv = net == null ? null : convert(doc, net, line.budget.currency, currency);
    const raw = conv ? flightTotal(doc, line, conv.amount) : null, amount = raw == null ? null : round2(raw);
    if (line.status !== "cancelled" && line.kind === "executable") { if (amount == null) unconverted++; else { planned += amount; stated += inPlanBasis(doc, raw!); byMarket[line.marketId] = round2((byMarket[line.marketId] ?? 0) + amount); byFlight[line.flightId] = round2((byFlight[line.flightId] ?? 0) + amount); } }
    const campaign = translation.campaigns.find(c => c.lineIds.includes(line.id));
    const sets = campaign?.adSets.filter(s => s.lineId === line.id) ?? [];
    const skippedWhy = translation.skipped.find(s => s.lineId === line.id)?.reason;
    const reasons = blocked.get(line.id) ?? [];
    const state = skippedWhy ? "not_launched" : reasons.length ? "blocked" : "ready";
    const { start, end } = lineDates(doc, line);
    const p = line.platform ?? "offline";
    if (line.status !== "cancelled") {
      const row = byPlatform[p] ??= { platform: p, label: label(p), lines: 0, budget: 0, campaigns: 0, adSets: 0, ads: 0, ready: 0, blocked: 0 };
      row.lines++; row.budget = round2(row.budget + (amount ?? 0));
      if (state === "ready") row.ready++; else if (state === "blocked") row.blocked++;
      row.adSets += sets.length; row.ads += sets.reduce((s, x) => s + x.ads.filter(a => !a.pending).length, 0);
    }
    return { id: line.id, label: line.label, platform: line.platform, marketId: line.marketId, flightId: line.flightId, accountRef: line.accountRef ?? null, start, end, budget: amount, currency, status: line.status, scope: line.scope, state, reasons, skipped: skippedWhy ?? null, campaignName: campaign?.campaignName ?? null, adSets: sets.map(s => ({ name: s.name, ads: s.ads.map(a => a.name) })), ...(created(campaign, sets) ? { created: created(campaign, sets)! } : {}) };
  });
  for (const c of translation.campaigns) if (byPlatform[c.platform]) byPlatform[c.platform].campaigns++;
  const total = doc.frame.budgetTotal ? convert(doc, doc.frame.budgetTotal.amount, doc.frame.budgetTotal.currency, currency)?.amount ?? null : null;
  const reserve = doc.frame.reserve ? convert(doc, doc.frame.reserve.amount, doc.frame.reserve.currency, currency)?.amount ?? 0 : 0;
  const checks: { code: string; blocking: boolean; message: string }[] = [];
  const gross = doc.frame.budgetBasis === "gross" && doc.frame.agencyFee ? " gross" : "";
  const gap = total == null ? 0 : round2(total - stated - reserve);
  if (total != null && Math.abs(gap) >= 0.01) checks.push({ code: "TOTAL_MISMATCH", blocking: true, message: `Lines add up to ${round2(stated)} ${currency}${gross}${reserve ? ` plus a ${round2(reserve)} ${currency} reserve` : ""}, the plan states ${round2(total)} ${currency}${gross}: ${gap > 0 ? `${gap} ${currency} would go unspent` : `${-gap} ${currency} over the total`}. Spread the difference over the lines, or correct the total the file means.` });
  const seen = new Set<string>();
  for (const w of [...translation.campaigns.flatMap(c => c.issues.filter(i => !i.blocking)), ...warnings]) for (const id of w.lineId ? [w.lineId] : w.lineIds ?? []) {
    const line = doc.lines.find(l => l.id === id), k = `${w.code}|${id}`;
    if (!line || seen.has(k)) continue;
    seen.add(k); checks.push({ code: w.code, blocking: false, message: `${line.label}: ${w.message}` });
  }
  if (unconverted) checks.push({ code: "FX_MISSING", blocking: true, message: `${unconverted} line(s) have no rate to ${currency}.` });
  for (const l of doc.lines) { const { start, end } = lineDates(doc, l); if (start < doc.frame.period.start || end > doc.frame.period.end) checks.push({ code: "OUTSIDE_PERIOD", blocking: false, message: `${l.label} runs ${start} to ${end}, outside the plan period.` }); }
  const open = doc.questions.filter(q => q.status === "open");
  return {
    name: doc.frame.name, code: doc.frame.code, period: doc.frame.period, currency,
    totals: { planned: round2(planned), stated: total == null ? null : round2(total), reserve: round2(reserve), byMarket, byFlight },
    platforms: Object.values(byPlatform).sort((a, b) => b.budget - a.budget),
    counts: { lines: doc.lines.length, ready: lines.filter(l => l.state === "ready").length, blocked: lines.filter(l => l.state === "blocked").length, notLaunched: lines.filter(l => l.state === "not_launched").length, campaigns: translation.campaigns.length, adSets: translation.campaigns.reduce((s, c) => s + c.adSets.length, 0), ads: translation.campaigns.reduce((s, c) => s + c.adSets.reduce((t, x) => t + x.ads.filter(a => !a.pending).length, 0), 0) },
    questions: { open: open.length, blocking: open.filter(q => q.blocking).length },
    checks, lines, facts: facts.map(f => ({ accountRef: f.accountRef, accountId: f.accountId, accountName: f.accountName, currency: f.currency })),
  };
}
function created(campaign: Translation["campaigns"][number] | undefined, sets: Translation["campaigns"][number]["adSets"]) {
  if (campaign?.budget.level === "campaign") return campaign.budget.mode === "lifetime" ? { budget: "lifetime" as const, amount: campaign.budget.lifetimeBudget, level: "campaign" as const } : { budget: "daily" as const, amount: campaign.budget.dailyBudget, level: "campaign" as const };
  const b = sets.map(s => s.budget).filter((x): x is NonNullable<typeof x> => !!x);
  if (!b.length) return null;
  if (b.every(x => x.mode === "lifetime")) return { budget: "lifetime" as const, amount: Math.round(b.reduce((n, x) => n + (x.mode === "lifetime" ? x.lifetimeBudget : 0), 0) * 100) / 100, level: "adset" as const };
  const days = b.flatMap(x => x.mode === "daily" ? x.schedule.map(y => y.dailyBudget) : []);
  return new Set(days).size === 1 ? { budget: "daily" as const, amount: Math.round(days[0] * b.length * 100) / 100, level: "adset" as const } : null;
}
export type PlanSummary = ReturnType<typeof summarize>;

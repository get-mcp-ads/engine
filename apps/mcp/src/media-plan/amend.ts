import { launchContract } from "../launcher/contract";
import { canonical } from "../launcher/store";
import { planSchema, type Launch, type LaunchPlan } from "../launcher/schema";
import type { LaunchPlanInput, Step } from "./targets/shared";

export function amendedPlan(launch: Launch, next: LaunchPlanInput, rewrite: (key: string) => boolean): { plan: LaunchPlanInput; renamed: Map<string, string> } {
  const renamed = new Map<string, string>();
  const suffix = `r${launch.revision + 1}`;
  const bare = (args: Step["arguments"]) => {
    const conf = (args as Record<string, unknown>)?.configuration;
    if (!conf || typeof conf !== "object" || !("request_id" in conf)) return args;
    const { request_id: _, ...rest } = conf as Record<string, unknown>;
    return { ...args, configuration: rest };
  };
  const same = (a: Step, b: Step) => canonical({ tool: a.tool, phase: a.phase ?? "build", arguments: bare(a.arguments), ready: a.ready }) === canonical({ tool: b.tool, phase: b.phase ?? "build", arguments: bare(b.arguments), ready: b.ready });
  const targets = next.targets.map(nt => {
    const old = launch.plan.targets.find(t => t.id === nt.id);
    if (!old) return nt;
    const done = (id: string) => launch.steps[`${old.id}/${id}`]?.status === "succeeded";
    const local = new Map<string, string>();
    const remap = (v: unknown): unknown => Array.isArray(v) ? v.map(remap) : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, k === "$ref" && typeof x === "string" && local.has(x.split("#")[0]) ? `${local.get(x.split("#")[0])}#${x.split("#").slice(1).join("#")}` : remap(x)]))
      : v;
    const written = new Set(nt.steps.map(s => s.id));
    const steps: Step[] = [];
    for (const raw of nt.steps) {
      const ns = { ...raw, arguments: remap(raw.arguments) as Step["arguments"] };
      const prior = old.steps.find(s => s.id === ns.id) as Step | undefined;
      if (!prior || !done(prior.id)) { steps.push(ns); continue; }
      if (same(prior, ns) || !rewrite(`${nt.id}/${ns.id}`)) { steps.push(prior); continue; }
      const id = `${ns.id}${suffix}`.slice(0, 64);
      steps.push(prior, { ...ns, id });
      local.set(ns.id, id); renamed.set(`${nt.id}/${ns.id}`, `${nt.id}/${id}`);
    }
    old.steps.forEach((s, i) => {
      if (!done(s.id) || written.has(s.id)) return;
      const before = old.steps.slice(0, i).reverse().find(p => steps.some(x => x.id === p.id));
      steps.splice(before ? steps.findIndex(x => x.id === before.id) + 1 : 0, 0, s as Step);
    });
    return { ...nt, steps };
  });
  const rekey = (targetId: string, stepId: string) => renamed.get(`${targetId}/${stepId}`)?.split("/")[1] ?? stepId;
  const assets = (next.assets ?? []).map(a => launch.plan.assets.some(s => s.id === a.id) ? { id: a.id, name: a.name, mimeType: a.mimeType, reuse: true as const } : a);
  const named = new Set<string>(), walk = (v: unknown): void => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") { const o = v as Record<string, unknown>; if (typeof o.$asset === "string") named.add(o.$asset); Object.values(o).forEach(walk); } };
  targets.forEach(t => t.steps.forEach(st => walk(st.arguments)));
  for (const id of named) { const a = launch.plan.assets.find(x => x.id === id); if (a && !assets.some(x => x.id === id)) assets.push({ id: a.id, name: a.name, mimeType: a.mimeType, reuse: true }); }
  const creativeGroups = next.creativeGroups?.map(g => ({ ...g, uses: g.uses.map(u => ({ ...u, stepId: rekey(u.targetId, u.stepId) })) }));
  const fields = next.requirements?.fields?.map(f => ({ ...f, stepId: rekey(f.targetId, f.stepId) }));
  const provenance = next.provenance && Object.fromEntries(Object.entries(next.provenance).map(([k, v]) => { const [t, s, ...rest] = k.split("/"); return [[t, rekey(t, s), ...rest].join("/"), v]; }));
  const plan: LaunchPlanInput = { ...next, assets, targets, ...(creativeGroups ? { creativeGroups } : {}), ...(next.requirements ? { requirements: { ...next.requirements, ...(fields ? { fields } : {}) } } : {}), ...(provenance ? { provenance } : {}) };
  const cap = plan.requirements?.dailyBudget;
  if (cap) {
    const daily = launchContract(planSchema.parse(plan) as LaunchPlan).budgets.filter(b => b.period === "day" && b.currency === cap.currency).reduce((t, b) => t + b.amount, 0);
    if (daily > cap.maximum) plan.requirements = { ...plan.requirements, dailyBudget: { ...cap, maximum: Math.round(daily * 100) / 100 } };
  }
  return { plan, renamed };
}

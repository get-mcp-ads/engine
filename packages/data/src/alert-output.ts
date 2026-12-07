import type { AuditFinding, KindEntity } from "./alert-kinds";

export const ALERT_OUTPUT_ITEMS = 20;
export const ALERT_OUTPUT_HISTORY = 5;
type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const cut = (v: unknown, max: number) => (typeof v === "string" && v.length > max ? `${v.slice(0, max - 3)}...` : v);
const spendOf = (v: { spend?: number | null }) => (typeof v.spend === "number" && Number.isFinite(v.spend) ? v.spend : -1);

function verdictCounts(findings: AuditFinding[]) {
  const counts: Record<string, number> = {};
  for (const f of findings) counts[f.verdict] = (counts[f.verdict] ?? 0) + 1;
  return counts;
}

const finding = (f: AuditFinding) => ({
  level: f.level, id: f.id, name: cut(f.name, 70), verdict: f.verdict, problem: cut(f.problem, 110),
  ...(f.suggestion ? { suggestion: cut(f.suggestion, 60) } : {}),
  ...(typeof f.spend === "number" ? { spend: f.spend } : {}),
});
const entity = (e: KindEntity) => ({
  id: e.id, name: cut(e.name, 90), state: e.state, value: e.value, threshold: e.threshold, spend: e.spend, ...(e.reason ? { reason: cut(e.reason, 140) } : {}),
});

export function compactAlertResult(raw: unknown, options: { items: boolean } = { items: true }) {
  const r = obj(raw);
  if (!Object.keys(r).length) return raw;
  const { entities, findings, open_entity_keys, new_entity_keys, warnings, ...rest } = r as Row & {
    entities?: KindEntity[]; findings?: AuditFinding[]; open_entity_keys?: unknown[]; new_entity_keys?: unknown[]; warnings?: unknown[];
  };
  const out: Row = { ...rest };
  if (Array.isArray(open_entity_keys)) out.open_count = open_entity_keys.length;
  if (Array.isArray(new_entity_keys)) out.new_count = new_entity_keys.length;
  if (Array.isArray(warnings) && warnings.length) out.warnings = warnings.slice(0, 3).map((w) => cut(w, 200));
  const more = (shown: number, total: number, noun: string, rank: string) =>
    total > shown ? `Showing ${shown} of ${total} ${noun}, ${rank}. The alert email lists every one of them.` : undefined;
  if (Array.isArray(findings)) {
    const total = typeof r.breach_count === "number" ? r.breach_count : findings.length;
    out.counts = Object.keys(obj(r.counts)).length ? r.counts : verdictCounts(findings);
    out.findings_total = total;
    if (options.items) {
      const fresh = new Set((new_entity_keys ?? []).map(String));
      const ranked = [...findings].sort((a, b) => spendOf(b) - spendOf(a) || a.name.localeCompare(b.name)).slice(0, ALERT_OUTPUT_ITEMS);
      out.findings = ranked.map((f) => ({ ...finding(f), ...(fresh.has(f.key) ? { new: true } : {}) }));
      const note = more(ranked.length, total, "findings", "ranked by spend");
      if (note) out.more = note;
    }
  }
  if (Array.isArray(entities) && !Array.isArray(findings)) {
    out.entities_total = entities.length;
    if (options.items) {
      const order = { breach: 0, insufficient_data: 1, ok: 2 } as Record<string, number>;
      const ranked = [...entities].sort((a, b) => (order[a.state] ?? 3) - (order[b.state] ?? 3) || spendOf(b) - spendOf(a)).slice(0, ALERT_OUTPUT_ITEMS);
      out.entities = ranked.map(entity);
      const note = more(ranked.length, entities.length, "monitored entities", "breaches first, then by spend");
      if (note) out.more = note;
    }
  }
  if (options.items) return out;
  const brief: Row = {};
  for (const key of ["kind", "state", "value", "threshold", "reason", "checked_at", "breach_count", "new_count", "findings_total", "entities_total"])
    if (out[key] !== undefined) brief[key] = key === "reason" ? cut(out[key], 120) : out[key];
  const window = obj(obj(r.current).window);
  if (window.since) brief.window = `${window.since} to ${window.until}`;
  return brief;
}

export function compactAlertResponse(data: Record<string, unknown>): Record<string, unknown> {
  const rule = (a: unknown, items: boolean) => {
    const alert = obj(a);
    if (!Object.keys(alert).length) return a;
    return { ...alert, ...(alert.last_result ? { last_result: compactAlertResult(alert.last_result, { items }) } : {}) };
  };
  const preview = "preview" in data && data.preview;
  const out: Record<string, unknown> = { ...data };
  if (data.alert) out.alert = rule(data.alert, !preview);
  if (preview) out.preview = compactAlertResult(data.preview, { items: true });
  if (Array.isArray(data.alerts)) out.alerts = data.alerts.map((a) => rule(a, false));
  const recent = (key: "runs" | "incidents", noun: string) => {
    const all = data[key] as unknown[];
    if (all.length > ALERT_OUTPUT_HISTORY) out[`${key}_note`] = `Showing the ${ALERT_OUTPUT_HISTORY} most recent of ${all.length} ${noun}.`;
    return all.slice(0, ALERT_OUTPUT_HISTORY);
  };
  if (Array.isArray(data.runs))
    out.runs = recent("runs", "checks").map((run) => { const r = obj(run); return r.result ? { ...r, result: compactAlertResult(r.result, { items: false }) } : run; });
  if (Array.isArray(data.incidents))
    out.incidents = recent("incidents", "incidents").map((incident) => {
      const { evidence, ...i } = obj(incident), e = obj(evidence);
      return Object.keys(e).length ? { ...i, evidence: { revision: e.revision, ...(e.result ? { result: compactAlertResult(e.result, { items: false }) } : {}) } } : incident;
    });
  return out;
}

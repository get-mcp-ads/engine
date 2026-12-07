import { describe, expect, it } from "vitest";
import { alertConfigSchema, auditResult, compactAlertResponse, compactAlertResult, type NamingAlertConfig } from "./alerts";

const ruleId = "9927b1b4-4a90-4d40-a29b-410bef993192";
const long = (n: number) => "x".repeat(n);
const naming = alertConfigSchema.parse({ kind: "naming", name: "Names", source: "tiktok_ads", account_id: "7000000000000000001", include_rewrite: true }) as NamingAlertConfig;
const worst = () => {
  const findings = Array.from({ length: 1200 }, (_, i) => ({
    key: `naming:ad:${1800000000000000 + i}:${i}`, level: "ad", id: String(1800000000000000 + i),
    name: `Image carousel ${i}_Prospecting_Video_winter_122026_${long(200)}`, verdict: ["fix", "rewrite"][i % 2],
    problem: `Missing market, phase is not one of the convention's values ${long(400)}`,
    campaign: long(200), suggestion: long(200), link: `https://example.test/${long(200)}`, spend: i,
  }));
  const result = auditResult(naming, { findings, checked: 1300, period: { since: "2026-11-28", until: "2026-12-04" }, warnings: Array.from({ length: 10 }, () => long(500)), checkedAt: "2026-12-05T06:00:00Z", counts: { fix: 600, rewrite: 600, follows: 100 } });
  return { ...result, open_entity_keys: findings.map((f) => f.key), new_entity_keys: findings.slice(0, 600).map((f) => f.key) };
};
const rule = (last_result: unknown) => ({ id: ruleId, revision: 3, config: naming, summary: "s", state: "active", next_run_at: null, last_checked_at: null, last_result, incident_open: true });
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

describe("alert tool responses stay small whatever the account holds", () => {
  it("keeps exact totals and the 20 findings with the most spend, and says where the rest is", () => {
    const out = compactAlertResult(worst(), { items: true }) as Record<string, any>;
    expect(out.findings_total).toBe(1200);
    expect(out.counts).toEqual({ fix: 600, rewrite: 600, follows: 100 });
    expect(out.open_count).toBe(1200);
    expect(out.new_count).toBe(600);
    expect(out.findings).toHaveLength(20);
    expect(out.findings[0]).toMatchObject({ spend: 999 });
    expect(out.entities).toBeUndefined();
    expect(out.open_entity_keys).toBeUndefined();
    expect(out.more).toBe("Showing 20 of 1200 findings, ranked by spend. The alert email lists every one of them.");
    expect(compactAlertResult(worst(), { items: false })).not.toHaveProperty("findings");
  });
  it("answers prepare and open under 25 KB with the text and structured copies together, and lists at a bounded size per rule", () => {
    const result = worst();
    const prepare = compactAlertResponse({ alert: rule(result), preview: result, notice: "Draft only." });
    const open = compactAlertResponse({
      alert: rule(result),
      runs: Array.from({ length: 30 }, (_, i) => ({ id: String(i), state: "completed", result })),
      incidents: Array.from({ length: 30 }, (_, i) => ({ id: String(i), kind: "triggered", evidence: { config: naming, revision: 3, result } })),
      updates: [],
    });
    const list = compactAlertResponse({ alerts: Array.from({ length: 25 }, () => rule(result)), max_active: 25 });
    for (const [name, response] of [["prepare", prepare], ["open", open]] as const) expect(bytes(response) * 2, name).toBeLessThan(25_000);
    expect(bytes(list) / 25).toBeLessThan(700);
    expect((prepare.alert as any).last_result.findings).toBeUndefined();
    expect((prepare.preview as any).findings).toHaveLength(20);
    expect((open.runs as any[])[0].result.findings).toBeUndefined();
    expect((open.incidents as any[])[0].evidence.result.findings_total).toBe(1200);
    expect(open.runs as any[]).toHaveLength(5);
    expect(open.runs_note).toBe("Showing the 5 most recent of 30 checks.");
    expect(bytes(result)).toBeGreaterThan(500_000);
  });
  it("bounds metric rules with many entities too", () => {
    const metric = { state: "breach", value: 1, entities: Array.from({ length: 1000 }, (_, i) => ({ key: `k${i}`, id: String(i), name: long(300), state: i % 2 ? "ok" : "breach", value: i, reference: null, threshold: 1, spend: i })), open_entity_keys: ["k0"] };
    const compact = compactAlertResult(metric, { items: true }) as Record<string, any>;
    expect(compact.entities).toHaveLength(20);
    expect(compact.entities.every((e: any) => e.state === "breach")).toBe(true);
    expect(compact.entities_total).toBe(1000);
    expect(bytes(compact)).toBeLessThan(8_000);
  });
  it("leaves small and older results readable", () => {
    expect(compactAlertResult(null, { items: true })).toBeNull();
    const metric = { state: "ok", value: 3, current: { window: { since: "a", until: "b" } } };
    expect(compactAlertResult(metric, { items: true })).toEqual(metric);
  });
});

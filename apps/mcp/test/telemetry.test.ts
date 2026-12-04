import fs from "node:fs";
import path from "node:path";
import { sqlClient } from "./sql-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeSkillMetrics, logSkillServe, logToolCall } from "../src/telemetry";
import SKILLS from "../src/generated/skills.json";

function databaseUrl(): string | null {
  if (process.env.DATABASE_URL_TEST) return process.env.DATABASE_URL_TEST;
  const file = path.resolve(__dirname, "../../../.env.local");
  if (!fs.existsSync(file)) return null;
  const line = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.startsWith("DATABASE_URL_TEST=")).pop();
  return line ? line.slice("DATABASE_URL_TEST=".length).replace(/^["']|["']$/g, "").trim() : null;
}

const url = databaseUrl();
const client = url ? sqlClient(url) : null;
const sql = client?.sql ?? null;
const ORG = "00000000-0000-4000-8000-0000000000fe";

describe.skipIf(!sql)("evaluation harness", () => {
  beforeAll(async () => {
    await sql!`DELETE FROM skill_events WHERE org_id = ${ORG}`;
    await sql!`DELETE FROM tool_events WHERE org_id = ${ORG}`;
    await sql!`DELETE FROM orgs WHERE id = ${ORG}`;
    await sql!`INSERT INTO orgs (id, name, plan) VALUES (${ORG}, 'test harness', 'free')`;
  });

  afterAll(async () => {
    await sql!`DELETE FROM skill_events WHERE org_id = ${ORG}`;
    await sql!`DELETE FROM tool_events WHERE org_id = ${ORG}`;
    await sql!`DELETE FROM orgs WHERE id = ${ORG}`;
  });

  it("writes both logs to the real columns", async () => {
    await logSkillServe(sql!, ORG, "creative-fatigue");
    await logToolCall(sql!, ORG, "meta_get_insights", true);
    const s = (await sql!`SELECT skill_slug FROM skill_events WHERE org_id = ${ORG}`) as { skill_slug: string }[];
    const t = (await sql!`SELECT tool, ok FROM tool_events WHERE org_id = ${ORG}`) as { tool: string; ok: boolean }[];
    expect(s.map((r) => r.skill_slug)).toContain("creative-fatigue");
    expect(t).toContainEqual({ tool: "meta_get_insights", ok: true });
  });

  it("computes follow-through, completion and error rate exactly", async () => {
    await sql!`DELETE FROM skill_events WHERE org_id = ${ORG}`;
    await sql!`DELETE FROM tool_events WHERE org_id = ${ORG}`;

    const skill = (SKILLS as { slug: string; procedure: { tools: string[] }[] }[]).find(
      (s) => s.slug === "creative-fatigue",
    )!;
    const tools = [...new Set(skill.procedure.flatMap((p) => p.tools))];
    expect(tools.length).toBeGreaterThanOrEqual(4);

    await logSkillServe(sql!, ORG, "creative-fatigue");
    const half = Math.ceil(tools.length / 2);
    for (const tool of tools.slice(0, half)) await logToolCall(sql!, ORG, tool, true);
    await logToolCall(sql!, ORG, tools[0], false);

    await logSkillServe(sql!, ORG, "creative-fatigue");

    const since = new Date(Date.now() - 10 * 60 * 1000);
    const metrics = await computeSkillMetrics(sql!, since);
    const m = metrics.find((x) => x.slug === "creative-fatigue")!;

    expect(m.serves).toBe(2);
    expect(m.followRate).toBeCloseTo(0.5, 5);
    expect(m.completionRate).toBeCloseTo(0.5, 5);
    expect(m.toolErrorRate).toBeCloseTo(1 / (half + 1), 5);
  });

  it("attributes nothing outside the one-hour window", async () => {
    await sql!`DELETE FROM skill_events WHERE org_id = ${ORG}`;
    await sql!`DELETE FROM tool_events WHERE org_id = ${ORG}`;
    await sql!`INSERT INTO skill_events (org_id, skill_slug, created_at)
      VALUES (${ORG}, 'creative-fatigue', now() - interval '2 hours')`;
    await logToolCall(sql!, ORG, "meta_get_insights", true);

    const metrics = await computeSkillMetrics(sql!, new Date(Date.now() - 3 * 60 * 60 * 1000));
    const m = metrics.find((x) => x.slug === "creative-fatigue")!;
    expect(m.followRate).toBe(0);
  });

  it("a write failure never breaks the call", async () => {
    const broken = (() => { throw new Error("boom"); }) as never;
    await expect(logSkillServe(broken, ORG, "x")).resolves.toBeUndefined();
    await expect(logToolCall(broken, ORG, "x", true)).resolves.toBeUndefined();
  });
});

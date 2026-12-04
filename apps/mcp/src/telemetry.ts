import type { Sql } from "./db";
import SKILLS from "./generated/skills.json";

export async function logSkillServe(sql: Sql | null, orgId: string, slug: string): Promise<void> {
  if (!sql) return;
  try {
    await sql`INSERT INTO skill_events (org_id, skill_slug) VALUES (${orgId}, ${slug})`;
  } catch {
  }
}

export async function logToolCall(sql: Sql | null, orgId: string, tool: string, ok: boolean): Promise<void> {
  if (!sql) return;
  try {
    await sql`INSERT INTO tool_events (org_id, tool, ok) VALUES (${orgId}, ${tool}, ${ok})`;
  } catch {
  }
}

export type SkillMetrics = {
  slug: string;
  serves: number;
  followRate: number;
  completionRate: number;
  toolErrorRate: number;
};

export async function computeSkillMetrics(sql: Sql, since: Date): Promise<SkillMetrics[]> {
  const toolsBySlug = new Map<string, string[]>(
    (SKILLS as { slug: string; procedure: { tools: string[] }[] }[]).map((s) => [
      s.slug,
      [...new Set(s.procedure.flatMap((p) => p.tools))],
    ]),
  );

  const serves = (await sql`
    SELECT id, org_id, skill_slug, created_at FROM skill_events
    WHERE created_at >= ${since.toISOString()}
    ORDER BY created_at
  `) as { id: string; org_id: string; skill_slug: string; created_at: string }[];

  const out = new Map<string, { serves: number; followed: number; completed: number; calls: number; errors: number }>();

  for (const serve of serves) {
    const tools = toolsBySlug.get(serve.skill_slug);
    if (!tools || tools.length === 0) continue;
    const stat = out.get(serve.skill_slug) ?? { serves: 0, followed: 0, completed: 0, calls: 0, errors: 0 };
    stat.serves += 1;

    const rows = (await sql`
      SELECT te.tool, te.ok FROM tool_events te
      JOIN skill_events se ON se.id = ${serve.id}
      WHERE te.org_id = ${serve.org_id}
        AND te.created_at >= se.created_at
        AND te.created_at < se.created_at + interval '1 hour'
        AND te.tool = ANY(${tools})
    `) as { tool: string; ok: boolean }[];

    if (rows.length > 0) stat.followed += 1;
    const distinct = new Set(rows.map((r) => r.tool));
    if (distinct.size >= Math.ceil(tools.length / 2)) stat.completed += 1;
    stat.calls += rows.length;
    stat.errors += rows.filter((r) => !r.ok).length;
    out.set(serve.skill_slug, stat);
  }

  return [...out.entries()]
    .map(([slug, s]) => ({
      slug,
      serves: s.serves,
      followRate: s.serves ? s.followed / s.serves : 0,
      completionRate: s.serves ? s.completed / s.serves : 0,
      toolErrorRate: s.calls ? s.errors / s.calls : 0,
    }))
    .sort((a, b) => b.serves - a.serves);
}

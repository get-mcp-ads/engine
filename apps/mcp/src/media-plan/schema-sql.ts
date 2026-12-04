import type { Sql } from "../db";

export const MEDIA_PLAN_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS media_plans (
    id uuid PRIMARY KEY,
    org_id text NOT NULL,
    workspace_id text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL DEFAULT 'period' CHECK (kind IN ('period','standing','launches')),
    current_version integer,
    draft_version integer,
    revision integer NOT NULL DEFAULT 1,
    period_start date,
    period_end date,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
  )`,
  `CREATE INDEX IF NOT EXISTS media_plans_workspace_idx ON media_plans (org_id, workspace_id, updated_at DESC) WHERE archived_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS media_plan_versions (
    plan_id uuid NOT NULL,
    version integer NOT NULL,
    state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','validated','superseded')),
    document jsonb NOT NULL,
    source jsonb NOT NULL DEFAULT '{}'::jsonb,
    hash text,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    validated_by text,
    validated_at timestamptz,
    PRIMARY KEY (plan_id, version)
  )`,
  `CREATE TABLE IF NOT EXISTS media_plan_launches (
    plan_id uuid NOT NULL,
    version integer NOT NULL,
    launch_id text NOT NULL,
    platform text NOT NULL,
    account_id text NOT NULL,
    line_ids text[] NOT NULL,
    campaign_keys text[] NOT NULL,
    step_lines jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    cancelled_at timestamptz,
    PRIMARY KEY (plan_id, launch_id)
  )`,
  `CREATE INDEX IF NOT EXISTS media_plan_launches_lines_idx ON media_plan_launches USING gin (line_ids) WHERE cancelled_at IS NULL`,
];

let ready: Promise<boolean> | null = null;
let readyFor: Sql | null = null;
export async function ensureMediaPlanSchema(sql: Sql): Promise<boolean> {
  if (ready && readyFor === sql) return ready;
  readyFor = sql;
  ready = (async () => {
    try {
      const client = sql as unknown as { query?: (text: string) => unknown; transaction?: (queries: unknown[]) => Promise<unknown> };
      if (typeof client.query === "function" && typeof client.transaction === "function") {
        const lock = client.query("SELECT pg_advisory_xact_lock(hashtext('getmcpads_media_plan_schema'))");
        await client.transaction([lock, ...MEDIA_PLAN_SCHEMA_STATEMENTS.map((statement) => client.query!(statement))]);
      } else {
        for (const statement of MEDIA_PLAN_SCHEMA_STATEMENTS) await sql(Object.assign([statement], { raw: [statement] }) as unknown as TemplateStringsArray);
      }
      return true;
    } catch (error) {
      console.error("[media-plan-schema] unavailable", error instanceof Error ? error.message : String(error));
      ready = null;
      return false;
    }
  })();
  return ready;
}
export function resetMediaPlanSchemaCache(): void { ready = null; readyFor = null; }

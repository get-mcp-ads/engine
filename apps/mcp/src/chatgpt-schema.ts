import type { Sql } from "./db";

export const CHATGPT_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS mcp_user_settings (
    org_id text NOT NULL,
    user_id text NOT NULL,
    settings jsonb NOT NULL DEFAULT '{}'::jsonb,
    revision integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS mcp_event_subscriptions (
    id text PRIMARY KEY,
    org_id text NOT NULL,
    user_id text NOT NULL,
    client_id text NOT NULL,
    workspace_ids text[],
    event_name text NOT NULL,
    arguments jsonb NOT NULL,
    arguments_key text NOT NULL,
    callback_url text NOT NULL,
    secret_ciphertext text NOT NULL,
    previous_secret_ciphertext text,
    previous_secret_until timestamptz,
    refresh_before timestamptz,
    watermark timestamptz NOT NULL DEFAULT now(),
    active boolean NOT NULL DEFAULT true,
    last_delivery_at timestamptz,
    last_error text,
    failed_since timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
  )`,
  `CREATE INDEX IF NOT EXISTS mcp_event_subscriptions_live_idx ON mcp_event_subscriptions (event_name, org_id) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS mcp_event_subscriptions_owner_idx ON mcp_event_subscriptions (org_id, user_id) WHERE deleted_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS mcp_event_deliveries (
    subscription_id text NOT NULL,
    event_id text NOT NULL,
    body text NOT NULL,
    occurred_at timestamptz NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    state text NOT NULL DEFAULT 'pending',
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    last_status integer,
    last_error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    delivered_at timestamptz,
    PRIMARY KEY (subscription_id, event_id)
  )`,
  `CREATE INDEX IF NOT EXISTS mcp_event_deliveries_due_idx ON mcp_event_deliveries (next_attempt_at) WHERE state = 'pending'`,
  `CREATE TABLE IF NOT EXISTS mcp_event_verifications (
    principal text NOT NULL,
    callback_url text NOT NULL,
    verified_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (principal, callback_url)
  )`,
  `CREATE TABLE IF NOT EXISTS mcp_entity_index (
    org_id text NOT NULL,
    workspace_id text NOT NULL,
    platform text NOT NULL,
    account_id text NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    name text NOT NULL,
    status text,
    seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, platform, account_id, entity_type, entity_id)
  )`,
  `CREATE INDEX IF NOT EXISTS mcp_entity_index_name_idx ON mcp_entity_index (org_id, lower(name) text_pattern_ops)`,
];

let ready: Promise<boolean> | null = null;
let readyFor: Sql | null = null;

let applied = false;

export async function ensureChatgptSchema(sql: Sql): Promise<boolean> {
  if (applied) return true;
  if (ready && readyFor === sql) return ready;
  readyFor = sql;
  ready = (async () => {
    try {
      const client = sql as unknown as {
        query?: (text: string) => unknown;
        transaction?: (queries: unknown[]) => Promise<unknown>;
      };
      if (typeof client.query === "function" && typeof client.transaction === "function") {
        const lock = client.query("SELECT pg_advisory_xact_lock(hashtext('getmcpads_chatgpt_extensions_schema'))");
        await client.transaction([lock, ...CHATGPT_SCHEMA_STATEMENTS.map((statement) => client.query!(statement))]);
      } else {
        for (const statement of CHATGPT_SCHEMA_STATEMENTS) {
          await sql(Object.assign([statement], { raw: [statement] }) as unknown as TemplateStringsArray);
        }
      }
      applied = true;
      return true;
    } catch (error) {
      console.error("[chatgpt-schema] unavailable", error instanceof Error ? error.message : String(error));
      ready = null;
      return false;
    }
  })();
  return ready;
}

export function resetChatgptSchemaCache(): void {
  applied = false;
  ready = null;
  readyFor = null;
}

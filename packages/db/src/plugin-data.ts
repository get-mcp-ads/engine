import type { WorkspaceSql } from "./workspaces";

export const PLUGIN_RETENTION_DAYS = {
  deliveries: 7,
  verifications: 7,
  entityIndex: 90,
} as const;

export type PluginPrincipal = { orgId?: string; userId?: string; clientId?: string };

const TABLES = ["mcp_user_settings", "mcp_event_subscriptions", "mcp_event_deliveries", "mcp_event_verifications", "mcp_entity_index"] as const;

async function presentTables(sql: WorkspaceSql): Promise<Set<string>> {
  const rows = await sql<{ name: string }>`SELECT c.relname AS name FROM pg_class c
    WHERE c.relkind = 'r' AND c.relname = ANY(${[...TABLES]}::text[]) AND pg_table_is_visible(c.oid)`;
  return new Set(rows.map((row) => row.name));
}

export async function erasePluginData(sql: WorkspaceSql, who: PluginPrincipal): Promise<void> {
  if (!who.orgId && !who.userId) throw new Error("erasePluginData needs an organization or a person.");
  if (who.clientId && !(who.orgId && who.userId)) throw new Error("A connection is named by its organization, person and client.");
  const tables = await presentTables(sql);
  const org = who.orgId ?? null, user = who.userId ?? null, client = who.clientId ?? null;
  if (tables.has("mcp_event_subscriptions") && tables.has("mcp_event_deliveries")) {
    await sql`WITH gone AS (
        DELETE FROM mcp_event_subscriptions
        WHERE (${org}::text IS NULL OR org_id = ${org}) AND (${user}::text IS NULL OR user_id = ${user})
          AND (${client}::text IS NULL OR client_id = ${client})
        RETURNING id)
      DELETE FROM mcp_event_deliveries WHERE subscription_id IN (SELECT id FROM gone)`;
  }
  if (tables.has("mcp_event_verifications")) {
    await sql`DELETE FROM mcp_event_verifications
      WHERE (${org}::text IS NULL OR split_part(principal, ':', 1) = ${org})
        AND (${user}::text IS NULL OR split_part(principal, ':', 2) = ${user})
        AND (${client}::text IS NULL OR principal = ${org}::text || ':' || ${user}::text || ':' || ${client}::text)`;
  }
  if (client) return;
  if (tables.has("mcp_user_settings")) {
    await sql`DELETE FROM mcp_user_settings
      WHERE (${org}::text IS NULL OR org_id = ${org}) AND (${user}::text IS NULL OR user_id = ${user})`;
  }
  if (!user && tables.has("mcp_entity_index")) {
    await sql`DELETE FROM mcp_entity_index WHERE org_id = ${org}`;
  }
}

export async function purgePluginData(sql: WorkspaceSql): Promise<void> {
  const tables = await presentTables(sql);
  const member = (org: string, user: string) =>
    `EXISTS (SELECT 1 FROM memberships m WHERE m.org_id::text = ${org} AND m.user_id::text = ${user})`;
  const run = (statement: string) => sql(Object.assign([statement], { raw: [statement] }) as unknown as TemplateStringsArray);
  if (tables.has("mcp_event_subscriptions") && tables.has("mcp_event_deliveries")) {
    await run(`WITH gone AS (
        DELETE FROM mcp_event_subscriptions s WHERE s.deleted_at IS NOT NULL OR NOT ${member("s.org_id", "s.user_id")}
        RETURNING id)
      DELETE FROM mcp_event_deliveries WHERE subscription_id IN (SELECT id FROM gone)`);
    await run(`DELETE FROM mcp_event_deliveries d
      WHERE NOT EXISTS (SELECT 1 FROM mcp_event_subscriptions s WHERE s.id = d.subscription_id)
        OR (d.state <> 'pending' AND d.created_at < now() - interval '${PLUGIN_RETENTION_DAYS.deliveries} days')`);
    await run(`UPDATE mcp_event_subscriptions SET previous_secret_ciphertext = NULL, previous_secret_until = NULL
      WHERE previous_secret_ciphertext IS NOT NULL AND (previous_secret_until IS NULL OR previous_secret_until < now())`);
  }
  if (tables.has("mcp_event_verifications")) {
    await run(`DELETE FROM mcp_event_verifications v
      WHERE v.verified_at < now() - interval '${PLUGIN_RETENTION_DAYS.verifications} days'
        OR NOT ${member("split_part(v.principal, ':', 1)", "split_part(v.principal, ':', 2)")}`);
  }
  if (tables.has("mcp_user_settings")) {
    await run(`DELETE FROM mcp_user_settings s WHERE NOT ${member("s.org_id", "s.user_id")}`);
  }
  if (tables.has("mcp_entity_index")) {
    await run(`DELETE FROM mcp_entity_index e
      WHERE e.seen_at < now() - interval '${PLUGIN_RETENTION_DAYS.entityIndex} days'
        OR NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id::text = e.org_id)`);
  }
}

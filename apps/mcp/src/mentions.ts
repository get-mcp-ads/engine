import { platformLogo } from "./cockpit";
import type { Env } from "./types";
type UrlEnv = Pick<Env, "APP_BASE_URL" | "MCP_PUBLIC_URL" | "MCP_ISSUER">;
import type { Sql } from "./db";
import { ensureChatgptSchema } from "./chatgpt-schema";
import type { BoundAccount } from "./types";

type Row = Record<string, unknown>;

export const MENTION_TOOL = "search_mentions";
export const MENTION_SCHEME = "getmcpads:";

export type MentionItem = {
  type: "resource";
  resourceUri: string;
  title: string;
  subtitle?: string;
  icons?: { src: string; mimeType?: string }[];
};

type Workspace = {
  id: string;
  name: string;
  connections: { platform: string; accounts: { id: string; name: string; currency?: string }[] }[];
};

const LABELS: Record<string, string> = {
  meta_ads: "Meta", google_ads: "Google Ads", tiktok_ads: "TikTok", pinterest_ads: "Pinterest", snapchat_ads: "Snapchat",
  linkedin_ads: "LinkedIn", reddit_ads: "Reddit", bing_ads: "Microsoft Advertising", amazon_ads: "Amazon Ads",
  apple_ads: "Apple Ads", x_ads: "X Ads", rtb_house: "RTB House", ga4: "Google Analytics", search_console: "Search Console",
};
const label = (platform: string) => LABELS[platform] ?? platform;
const serverIcon = (env: UrlEnv) => ({ src: platformLogo("", env), mimeType: "image/svg+xml" });
const logo = (platform: string, env: UrlEnv) => ({ src: platformLogo(platform, env), mimeType: "image/svg+xml" });

const enc = encodeURIComponent;

export function accountUri(platform: string, accountId: string, workspaceId: string) {
  return `getmcpads://account/${enc(platform)}/${enc(accountId)}?workspace=${enc(workspaceId)}`;
}
export function campaignUri(platform: string, accountId: string, campaignId: string, workspaceId: string) {
  return `getmcpads://campaign/${enc(platform)}/${enc(accountId)}/${enc(campaignId)}?workspace=${enc(workspaceId)}`;
}

export async function indexEntities(sql: Sql, account: BoundAccount, workspaceId: string, platform: string, accountId: string, entities: { id: string; name: string; status?: string | null }[], entityType: "campaign") {
  const clean = entities
    .filter((e) => typeof e.id === "string" && e.id && typeof e.name === "string" && e.name.trim())
    .slice(0, 200)
    .map((e) => ({ id: e.id.slice(0, 200), name: e.name.trim().slice(0, 300), status: e.status ? String(e.status).slice(0, 40) : null }));
  if (!clean.length || account.dev || !await ensureChatgptSchema(sql)) return;
  await sql`
    INSERT INTO mcp_entity_index (org_id, workspace_id, platform, account_id, entity_type, entity_id, name, status, seen_at)
    SELECT ${account.orgId}, ${workspaceId}, ${platform}, ${accountId}, ${entityType}, e.id, e.name, e.status, now()
    FROM jsonb_to_recordset(${JSON.stringify(clean)}::jsonb) AS e(id text, name text, status text)
    ON CONFLICT (org_id, platform, account_id, entity_type, entity_id)
    DO UPDATE SET name = EXCLUDED.name, status = COALESCE(EXCLUDED.status, mcp_entity_index.status), workspace_id = EXCLUDED.workspace_id, seen_at = now()`;
}

export function extractCampaigns(payload: unknown): { id: string; name: string; status: string | null }[] {
  const out: { id: string; name: string; status: string | null }[] = [];
  const visit = (value: unknown, depth: number) => {
    if (depth > 4 || out.length >= 200) return;
    if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return; }
    if (!value || typeof value !== "object") return;
    const row = value as Row;
    const id = row.campaign_id ?? row.campaignId ?? row.id;
    const name = row.campaign_name ?? row.campaignName ?? row.name;
    if ((typeof id === "string" || typeof id === "number") && typeof name === "string" && name.trim()) {
      const status = row.status ?? row.effective_status ?? row.operation_status ?? row.primary_status ?? row.configured_status ?? null;
      out.push({ id: String(id), name, status: typeof status === "string" ? status : null });
      return;
    }
    for (const key of ["data", "campaigns", "results", "items", "list", "rows", "elements"]) if (key in row) visit(row[key], depth + 1);
  };
  visit(payload, 0);
  return out;
}

function matches(query: string, ...fields: (string | undefined | null)[]) {
  if (!query) return true;
  const haystack = fields.filter(Boolean).join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => haystack.includes(word));
}

export async function searchMentions(sql: Sql | null, account: BoundAccount, workspaces: Workspace[], rawQuery: unknown, defaultWorkspaceId: string | null = null, env: UrlEnv = {}): Promise<{ items: MentionItem[] }> {
  const query = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 120) : "";
  const items: MentionItem[] = [];
  const ordered = [...workspaces].sort((a, b) => Number(b.id === defaultWorkspaceId) - Number(a.id === defaultWorkspaceId));
  const multi = workspaces.length > 1;

  for (const w of ordered) {
    for (const c of w.connections) {
      for (const a of c.accounts) {
        if (!matches(query, a.name, a.id, label(c.platform), w.name)) continue;
        items.push({
          type: "resource",
          resourceUri: accountUri(c.platform, a.id, w.id),
          title: a.name || a.id,
          subtitle: `${label(c.platform)} ad account · ${a.id}${multi ? ` · ${w.name}` : ""}`,
          icons: [logo(c.platform, env)],
        });
      }
    }
  }
  if (multi) {
    for (const w of ordered) {
      if (!matches(query, w.name, "client workspace")) continue;
      const count = w.connections.reduce((n, c) => n + c.accounts.length, 0);
      items.push({ type: "resource", resourceUri: `getmcpads://workspace/${enc(w.id)}`, title: w.name, subtitle: `Client workspace · ${count} account${count === 1 ? "" : "s"}`, icons: [serverIcon(env)] });
    }
  }

  if (sql && !account.dev && query.length >= 2 && await ensureChatgptSchema(sql)) {
    const scope = workspaces.map((w) => w.id);
    const names = new Map(workspaces.flatMap((w) => w.connections.flatMap((c) => c.accounts.map((a) => [`${c.platform}:${a.id}`, a.name] as const))));
    try {
      const pattern = `%${query.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      const campaigns = await sql`SELECT workspace_id, platform, account_id, entity_id, name, status FROM mcp_entity_index
        WHERE org_id = ${account.orgId} AND workspace_id = ANY(${scope}::text[]) AND entity_type = 'campaign' AND lower(name) LIKE ${pattern}
        ORDER BY seen_at DESC LIMIT 12` as Row[];
      for (const row of campaigns) {
        const platform = String(row.platform), accountId = String(row.account_id);
        items.push({
          type: "resource",
          resourceUri: campaignUri(platform, accountId, String(row.entity_id), String(row.workspace_id)),
          title: String(row.name),
          subtitle: `${label(platform)} campaign · ${names.get(`${platform}:${accountId}`) ?? accountId}${row.status ? ` · ${String(row.status).toLowerCase()}` : ""}`,
          icons: [logo(platform, env)],
        });
      }
    } catch { }
    try {
      const alerts = await sql`SELECT id, config->>'name' AS name, config->>'source' AS source, state FROM alert_rules
        WHERE org_id::text = ${account.orgId} AND workspace_id::text = ANY(${scope}::text[]) AND state <> 'archived'
          AND lower(config->>'name') LIKE ${`%${query.toLowerCase()}%`}
        ORDER BY updated_at DESC LIMIT 6` as Row[];
      for (const row of alerts) {
        items.push({ type: "resource", resourceUri: `getmcpads://alert/${enc(String(row.id))}`, title: String(row.name ?? "Alert"), subtitle: `Alert · ${label(String(row.source))} · ${String(row.state)}`, icons: [logo(String(row.source), env)] });
      }
    } catch { /* Alerts are only visible on eligible plans. */ }
    try {
      const launches = await sql`SELECT id, plan->>'title' AS title, approved_at FROM campaign_launches
        WHERE org_id::text = ${account.orgId} AND clerk_user_id = ${account.clerkUserId} AND workspace_id::text = ANY(${scope}::text[])
          AND lower(plan->>'title') LIKE ${`%${query.toLowerCase()}%`}
        ORDER BY updated_at DESC LIMIT 6` as Row[];
      for (const row of launches) {
        items.push({ type: "resource", resourceUri: `getmcpads://launch/${enc(String(row.id))}`, title: String(row.title ?? "Campaign launch"), subtitle: `Campaign launch · ${row.approved_at ? "approved" : "draft"}`, icons: [serverIcon(env)] });
      }
    } catch { /* Launches are optional in search. */ }
  }
  return { items: items.slice(0, 30) };
}

export function isMentionUri(uri: string): boolean {
  return uri.startsWith("getmcpads://");
}

function parse(uri: string): { kind: string; parts: string[]; workspace: string | null } | null {
  let url: URL;
  try { url = new URL(uri); } catch { return null; }
  if (url.protocol !== MENTION_SCHEME) return null;
  const parts = url.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
  return { kind: url.hostname, parts, workspace: url.searchParams.get("workspace") };
}

function markdown(uri: string, text: string) {
  return { contents: [{ uri, mimeType: "text/markdown", text }] };
}

export async function readMention(sql: Sql | null, account: BoundAccount, workspaces: Workspace[], uri: string) {
  const parsed = parse(uri);
  if (!parsed) return null;
  const inScope = (id: string | null) => workspaces.find((w) => w.id === id);
  if (parsed.kind === "account" || parsed.kind === "campaign") {
    const [platform, accountId, campaignId] = parsed.parts;
    const workspace = inScope(parsed.workspace);
    const accountRow = workspace?.connections.find((c) => c.platform === platform)?.accounts.find((a) => a.id === accountId);
    if (!workspace || !accountRow) return null;
    const lines = [
      `# ${accountRow.name || accountId}`,
      "",
      `- Source: ${label(platform)} (\`${platform}\`)`,
      `- Ad account ID: \`${accountId}\``,
      `- Client workspace: ${workspace.name} (workspace_id \`${workspace.id}\`)`,
      ...(accountRow.currency ? [`- Currency: ${accountRow.currency}`] : []),
    ];
    if (parsed.kind === "campaign" && campaignId) {
      let name = campaignId;
      if (sql && await ensureChatgptSchema(sql)) {
        const [row] = await sql`SELECT name, status FROM mcp_entity_index WHERE org_id = ${account.orgId} AND platform = ${platform} AND account_id = ${accountId}
          AND entity_type = 'campaign' AND entity_id = ${campaignId} LIMIT 1` as Row[];
        if (row) { name = String(row.name); if (row.status) lines.push(`- Last seen status: ${String(row.status)}`); }
      }
      lines.splice(0, 1, `# ${name}`, "", `Campaign \`${campaignId}\` in ${accountRow.name || accountId}.`);
    }
    lines.push("", "Pass workspace_id and this account ID to the source's tools; list_accounts confirms the selection. Figures are not included here: read them with the reporting tools for the dates the person asks about.");
    return markdown(uri, lines.join("\n"));
  }
  if (parsed.kind === "workspace") {
    const workspace = inScope(parsed.parts[0] ?? null);
    if (!workspace) return null;
    const accounts = workspace.connections.flatMap((c) => c.accounts.map((a) => `- ${label(c.platform)}: ${a.name || a.id} (\`${a.id}\`)`));
    return markdown(uri, [`# ${workspace.name}`, "", `Client workspace \`${workspace.id}\`. Use workspace_id=${workspace.id} on every call for this client.`, "", "## Selected accounts", ...(accounts.length ? accounts : ["No account selected yet."])].join("\n"));
  }
  if (!sql || account.dev) return null;
  const scope = workspaces.map((w) => w.id);
  if (parsed.kind === "alert") {
    const [row] = await sql`SELECT id, workspace_id, state, config FROM alert_rules WHERE id::text = ${parsed.parts[0] ?? ""} AND org_id::text = ${account.orgId}
      AND workspace_id::text = ANY(${scope}::text[]) LIMIT 1` as Row[];
    if (!row) return null;
    const config = (row.config ?? {}) as Row;
    return markdown(uri, [`# ${String(config.name ?? "Alert")}`, "", `- Alert ID: \`${String(row.id)}\``, `- State: ${String(row.state)}`, `- Source: ${label(String(config.source))}, account \`${String(config.account_id ?? "")}\``, `- Metric: ${String(config.metric ?? "")} ${String(config.comparison ?? "")} ${String(config.threshold ?? "")}`, `- Client workspace: \`${String(row.workspace_id)}\``, "", "Read it with open_alert. Subscribe to the alert.triggered event with this alert_id to act when it fires."].join("\n"));
  }
  if (parsed.kind === "launch") {
    const [row] = await sql`SELECT id, workspace_id, plan->>'title' AS title, approved_at, cancelled_at FROM campaign_launches WHERE id::text = ${parsed.parts[0] ?? ""}
      AND org_id::text = ${account.orgId} AND clerk_user_id = ${account.clerkUserId} AND workspace_id::text = ANY(${scope}::text[]) LIMIT 1` as Row[];
    if (!row) return null;
    return markdown(uri, [`# ${String(row.title ?? "Campaign launch")}`, "", `- Launch ID: \`${String(row.id)}\``, `- State: ${row.cancelled_at ? "cancelled" : row.approved_at ? "approved" : "draft"}`, `- Client workspace: \`${String(row.workspace_id)}\``, "", "Open it with open_campaign_launch before any change."].join("\n"));
  }
  return null;
}

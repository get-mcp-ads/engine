import { pooledRateScope } from "@get-mcp-ads/db/rate-policy";
import { workspaceSql } from "./workspace-db";
import type { WorkspacePermission } from "@get-mcp-ads/db/workspaces";
import { currentUser } from "@/lib/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PLANS, effectiveLimits, periodStart, type Extras, type Plan } from "@get-mcp-ads/db/plans";
import { adConnections, mcpTokens, memberships, orgs, rateWindows, usageMonthly, type MembershipRole,
  toolEvents,
} from "@get-mcp-ads/db/schema";
import { and, eq, isNull, like, or, sql } from "drizzle-orm";
import { db } from "./db";
import { firstRow } from "./rows";

export type Workspace = {
  workspaceId: string;
  workspaceName: string;
  permission: WorkspacePermission;
  legacyProSeats: number;
  orgId: string;
  orgName: string;
  userId: string;
  plan: Plan;
  enterpriseSeatLimit?: number | null;
  role: MembershipRole;
  createdAt: Date;
  extras: Extras;
};

export type WorkspaceRef = {
  orgId: string;
  orgName: string;
  role: MembershipRole;
  plan: Plan;
  enterpriseSeatLimit?: number | null;
  createdAt: Date;
  extras: Extras;
};

const ACTIVE_ORG_COOKIE = "gma_org";

export type { AvailableAccount } from "./platform-accounts";
import type { AvailableAccount } from "./platform-accounts";

export type Connection = {
  platform: string;
  status: string;
  accountIds: string[];
  available: AvailableAccount[];
  updatedAt: Date;
  elsewhere?: Record<string, string[]>;
};

export function currentPeriod(orgCreatedAt: Date, now = new Date()): number {
  const start = periodStart(orgCreatedAt, now);
  return start.getUTCFullYear() * 10_000 + (start.getUTCMonth() + 1) * 100 + start.getUTCDate();
}

function displayName(user: NonNullable<Awaited<ReturnType<typeof currentUser>>>): string {
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  if (full) return full;
  const email = user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress;
  return email?.split("@")[0] ?? "My organization";
}

export async function provisionWorkspace(
  clerkUserId: string,
  email: string | null,
  name: string,
  referredByOrgId?: string | null,
): Promise<{ userId: string; orgId: string | null }> {
  const rows = await db().execute<{ user_id: string; org_id: string | null; awaiting_invitation: boolean }>(sql`
    WITH upserted_user AS (
      INSERT INTO users (clerk_user_id, email, name)
      VALUES (${clerkUserId}, ${email}, ${name})
      ON CONFLICT (clerk_user_id)
        DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name
      RETURNING id
    ),
    existing_membership AS (
      SELECT m.org_id
      FROM memberships m, upserted_user u
      WHERE m.user_id = u.id
      ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
        m.created_at, m.org_id
      LIMIT 1
    ),
    pending_invitation AS (
      SELECT 1 FROM invitations i
      WHERE lower(i.email) = lower(trim(${email ?? ""}))
        AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
      LIMIT 1
    ),
    created_org AS (
      INSERT INTO orgs (name, plan, referred_by_org_id)
      SELECT ${name}, 'enterprise'::plan, (SELECT o.id FROM orgs o WHERE o.id = ${referredByOrgId ?? null}::uuid)
      WHERE NOT EXISTS (SELECT 1 FROM existing_membership)
        AND NOT EXISTS (SELECT 1 FROM pending_invitation)
      RETURNING id
    ),
    created_membership AS (
      INSERT INTO memberships (org_id, user_id, role)
      SELECT created_org.id, u.id, 'owner'::membership_role
      FROM created_org, upserted_user u
      RETURNING org_id
    )
    SELECT
      u.id AS user_id,
      COALESCE(
        (SELECT org_id FROM existing_membership),
        (SELECT org_id FROM created_membership)
      ) AS org_id,
      EXISTS (SELECT 1 FROM pending_invitation) AS awaiting_invitation
    FROM upserted_user u
  `);

  const row = firstRow(rows as never) as { user_id: string; org_id: string | null; awaiting_invitation: boolean } | undefined;
  if (!row || (!row.org_id && !row.awaiting_invitation)) throw new Error("provisioning_failed");
  return { userId: row.user_id, orgId: row.org_id };
}

export async function provisionUser(clerkUserId: string, email: string | null, name: string): Promise<string> {
  const rows = await db().execute<{ id: string }>(sql`
    INSERT INTO users (clerk_user_id, email, name)
    VALUES (${clerkUserId}, ${email}, ${name})
    ON CONFLICT (clerk_user_id) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name
    RETURNING id
  `);
  const row = firstRow(rows as never) as { id: string } | undefined;
  if (!row) throw new Error("provisioning_failed");
  return row.id;
}

async function readExistingWorkspace(
  clerkUserId: string,
): Promise<{ userId: string; orgId: string } | null> {
  const rows = await db().execute<{ user_id: string; org_id: string }>(sql`
    SELECT u.id AS user_id, m.org_id AS org_id
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE u.clerk_user_id = ${clerkUserId}
    ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
      m.created_at, m.org_id
    LIMIT 1
  `);
  const row = firstRow(rows as never) as { user_id: string; org_id: string } | undefined;
  return row?.org_id ? { userId: row.user_id, orgId: row.org_id } : null;
}

export async function listWorkspaces(userId: string): Promise<WorkspaceRef[]> {
  const rows = await db()
    .select({
      orgId: orgs.id,
      orgName: orgs.name,
      role: memberships.role,
      plan: orgs.plan,
      createdAt: orgs.createdAt,
      extraAccounts: orgs.extraAccounts,
      extraSeats: orgs.extraSeats,
      enterpriseSeatLimit: orgs.enterpriseSeatLimit,
      legacyProSeats: orgs.legacyProSeats,
    })
    .from(memberships)
    .innerJoin(orgs, eq(orgs.id, memberships.orgId))
    .where(eq(memberships.userId, userId));

  const rank: Record<MembershipRole, number> = { owner: 0, admin: 1, member: 2 };
  return rows
    .map(({ extraAccounts, extraSeats, ...r }) => ({
      ...r,
      plan: r.plan as Plan,
      extras: { accounts: extraAccounts, seats: extraSeats },
    }))
    .sort((a, b) => rank[a.role] - rank[b.role] || a.orgName.localeCompare(b.orgName));
}

export async function setActiveWorkspace(userId: string, orgId: string): Promise<boolean> {
  const allowed = await listWorkspaces(userId);
  if (!allowed.some((w) => w.orgId === orgId)) return false;
  (await cookies()).set(ACTIVE_ORG_COOKIE, orgId, {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return true;
}

export async function requireWorkspace(): Promise<Workspace> {
  const user = await currentUser();
  if (!user) redirect("/sign-in");

  const email =
    user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress ?? null;
  const name = displayName(user);

  let ids: { userId: string; orgId: string | null };
  try {
    ids = await provisionWorkspace(user.id, email, name);
  } catch {
    const existing = await readExistingWorkspace(user.id);
    if (!existing) throw new Error("provisioning_failed");
    ids = existing;
  }

  if (!ids.orgId) redirect("/organization-access");

  const cookieStore = await cookies();
  const workspace = await workspaceFor(ids.userId, ids.orgId, cookieStore.get(ACTIVE_ORG_COOKIE)?.value, cookieStore.get("gma_workspace")?.value, name);
  if (!workspace) redirect("/organization-access");
  return workspace;
}

export async function workspaceFor(userId: string, ownOrgId: string | null, chosenOrgId?: string, chosenWorkspaceId?: string, fallbackName = "", strict = false): Promise<Workspace | null> {
  const workspaces = await listWorkspaces(userId);
  const chosen = workspaces.find((w) => w.orgId === chosenOrgId);
  if (strict && !chosen) return null;
  const active =
    chosen ??
    workspaces.find((w) => w.orgId === ownOrgId) ??
    workspaces[0];

  if (!active) return null;

  const ids = { userId, orgId: active.orgId };
  const name = fallbackName;
  const scopes = await listClientWorkspaces(active.orgId, ids.userId);
  const selected = scopes.find(w => w.id === chosenWorkspaceId) ?? scopes[0];
  const [org] = await workspaceSql<{legacy_pro_seats:number}>`SELECT legacy_pro_seats FROM orgs WHERE id=${active.orgId}`;
  return {
    workspaceId: selected?.id ?? "00000000-0000-0000-0000-000000000000",
    workspaceName: selected?.name ?? "No workspace assigned",
    permission: selected?.permission ?? "read",
    legacyProSeats: org?.legacy_pro_seats ?? 0,
    orgId: active.orgId,
    userId: ids.userId,
    orgName: active.orgName || name,
    plan: active.plan,
    enterpriseSeatLimit: active.enterpriseSeatLimit,
    role: active.role,
    createdAt: active.createdAt,
    extras: active.extras,
  };
}

export async function listConnections(orgId: string, workspaceId?: string, owner?: string, options: { inventory?: boolean } = {}): Promise<Connection[]> {
  const all = await db()
    .select({
      platform: adConnections.platform,
      status: adConnections.status,
      accountIds: adConnections.accountIds,
      metadata: adConnections.metadata,
      updatedAt: adConnections.updatedAt,
      createdBy: adConnections.createdBy,
    })
    .from(adConnections)
    .where(eq(adConnections.orgId, orgId));
  let rows = all;

  const placedElsewhere = new Map<string, Record<string, string[]>>();
  if (workspaceId && options.inventory) {
    const grants = await workspaceSql<{platform:string;account_id:string}>`SELECT platform,account_id FROM workspace_accounts WHERE org_id=${orgId} AND workspace_id=${workspaceId}`;
    const others = await workspaceSql<{platform:string;account_id:string;name:string}>`SELECT a.platform,a.account_id,w.name FROM workspace_accounts a JOIN workspaces w ON w.org_id=a.org_id AND w.id=a.workspace_id WHERE a.org_id=${orgId} AND a.workspace_id<>${workspaceId} AND w.archived_at IS NULL
      AND (${owner ?? null}::uuid IS NULL OR EXISTS(SELECT 1 FROM workspace_memberships wm WHERE wm.workspace_id=w.id AND wm.user_id=${owner ?? null}::uuid)) ORDER BY w.is_default DESC,w.name`;
    for (const o of others) {
      const byId = placedElsewhere.get(o.platform) ?? {};
      (byId[o.account_id] ??= []).push(o.name);
      placedElsewhere.set(o.platform, byId);
    }
    for (const row of rows) {
      const ids = new Set(grants.filter(a=>a.platform===row.platform).map(a=>a.account_id));
      const own = owner === undefined || row.createdBy === owner;
      row.accountIds = (row.accountIds ?? []).filter(id=>ids.has(id));
      if (row.metadata && !own) row.metadata = { ...row.metadata, available: ((row.metadata.available ?? []) as AvailableAccount[]).filter(a=>ids.has(a.id)) };
    }
    if (owner) rows = rows.filter(row => row.createdBy === owner || row.accountIds.length > 0);
  } else if (workspaceId) {
    const grants = await workspaceSql<{platform:string;account_id:string}>`SELECT platform,account_id FROM workspace_accounts WHERE org_id=${orgId} AND workspace_id=${workspaceId}`;
    const elsewhere = owner ? await workspaceSql<{platform:string;account_id:string}>`SELECT platform,account_id FROM workspace_accounts WHERE org_id=${orgId} AND workspace_id<>${workspaceId}` : [];
    for (const row of rows) {
      const ids = new Set(grants.filter(a=>a.platform===row.platform).map(a=>a.account_id));
      const taken = new Set(elsewhere.filter(a=>a.platform===row.platform).map(a=>a.account_id));
      const own = owner !== undefined && row.createdBy === owner;
      row.accountIds = (row.accountIds ?? []).filter(id=>ids.has(id));
      if (row.metadata) row.metadata = { ...row.metadata, available: ((row.metadata.available ?? []) as AvailableAccount[]).filter(a=>ids.has(a.id) || (own && !taken.has(a.id))) };
    }
    if (owner) rows = rows.filter(row => row.createdBy === owner || row.accountIds.length > 0);
  }
  const visible = rows.filter((r) => (r.platform !== "reddit_ads" || (process.env.ADS_REDDIT_MCP_ENABLED === "true" && r.status === "active")) && !(r.platform === "bing_ads" && r.metadata?.environment !== "production" && r.metadata?.privatePreview && !r.metadata?.mcpEnabled)).map((r) => ({
    platform: r.platform,
    status: r.status,
    accountIds: r.accountIds ?? [],
    available: ((r.metadata as { available?: AvailableAccount[] } | null)?.available ?? []),
    updatedAt: r.updatedAt,
  }));
  const merged = new Map<string,Connection>();
  for(const row of visible) {
    const prior=merged.get(row.platform);
    const active=row.status==='active';
    const available=active?row.available:[];
    const ids=active?row.accountIds.filter(id=>available.some(a=>a.id===id)):[];
    if(!prior) merged.set(row.platform,{...row,available,accountIds:ids,...(placedElsewhere.has(row.platform)?{elsewhere:placedElsewhere.get(row.platform)}:{})});
    else merged.set(row.platform,{...prior,status:active?'active':prior.status,updatedAt:row.updatedAt>prior.updatedAt?row.updatedAt:prior.updatedAt,
      accountIds:[...new Set([...prior.accountIds,...ids])],available:[...new Map([...prior.available,...available].map(a=>[a.id,a])).values()]});
  }
  return [...merged.values()];
}

export async function monthlyCalls(orgId: string, orgCreatedAt: Date): Promise<number> {
  const [row] = await db()
    .select({ calls: usageMonthly.calls })
    .from(usageMonthly)
    .where(
      and(
        eq(usageMonthly.orgId, orgId),
        eq(usageMonthly.periodStart, currentPeriod(orgCreatedAt)),
      ),
    )
    .limit(1);
  return row?.calls ?? 0;
}

export async function registeredMcpClients(orgId: string): Promise<number> {
  const [row] = await db()
    .select({
      count: sql<number>`count(distinct coalesce(${mcpTokens.clientId}, ${mcpTokens.id}::text))`,
    })
    .from(mcpTokens)
    .where(and(eq(mcpTokens.orgId, orgId), isNull(mcpTokens.revokedAt)));
  return Number(row?.count ?? 0);
}

export async function lastSuccessfulCall(orgId: string): Promise<Date | null> {
  const [row] = await db()
    .select({ at: sql<string | null>`max(${toolEvents.createdAt})` })
    .from(toolEvents)
    .where(and(eq(toolEvents.orgId, orgId), eq(toolEvents.ok, true)));
  return row?.at ? new Date(row.at) : null;
}

export function planLimits(plan: Plan) {
  return PLANS[plan];
}

export function limitsOf(workspace: { plan: Plan; extras: Extras; enterpriseSeatLimit?: number | null }) {
  return effectiveLimits(workspace.plan, workspace.extras, workspace.enterpriseSeatLimit);
}

export async function hourlyUsage(orgId: string) {
  const start = Math.floor(Date.now() / 3_600_000) * 3_600;
  const pool = pooledRateScope(orgId);
  const rows = await db()
    .select({ scope: rateWindows.scope, units: rateWindows.units })
    .from(rateWindows)
    .where(and(or(eq(rateWindows.scope, pool), like(rateWindows.scope, `usage:${orgId}:%:hour`)), eq(rateWindows.windowStart, start)));
  const bySource: Record<string, number> = {};
  let used = 0;
  for (const row of rows) {
    if (row.scope === pool) used = row.units;
    else {
      const platform = row.scope.split(":").at(-2);
      if (platform) bySource[platform] = row.units;
    }
  }
  return { used, limit: null, bySource, resetAt: new Date((start + 3600) * 1000).toISOString() };
}

export type ClientWorkspace = { id: string; name: string; is_default: boolean; permission: WorkspacePermission };
export async function listClientWorkspaces(orgId: string, userId: string): Promise<ClientWorkspace[]> {
  return workspaceSql<ClientWorkspace>`SELECT w.id,w.name,w.is_default,CASE WHEN m.role IN ('owner','admin') THEN 'write' ELSE wm.permission END AS permission
    FROM workspaces w JOIN memberships m ON m.org_id=w.org_id AND m.user_id=${userId}
    LEFT JOIN workspace_memberships wm ON wm.workspace_id=w.id AND wm.user_id=m.user_id
    WHERE w.org_id=${orgId} AND w.archived_at IS NULL
    AND (m.role IN ('owner','admin') OR wm.permission IS NOT NULL)
    ORDER BY w.is_default DESC,w.created_at,w.id`;
}

import {
  workspaceAccess,
  workspaceAccounts,
  WorkspaceError,
} from "@get-mcp-ads/db/workspaces";
import { recordAudit } from "@get-mcp-ads/db/audit";
import { effectiveLimits, periodStart, type Plan } from "@get-mcp-ads/db/plans";
import {
  accountKey,
  DataError,
  keyAccessSchema,
  keyInputSchema,
  SCOPES,
  type AccountGrant,
  type KeyAccountScope,
  type KeyInput,
  type Principal,
  type Scope,
  type Sql,
} from "./contracts";
import { randomSecret, sha256 } from "./crypto";
import { limitsFor } from "./policy";

export const DEMO_ACCOUNTS: AccountGrant[] = [
  { source: "meta_ads", account_id: "demo_meta" },
  { source: "google_ads", account_id: "demo_google" },
];
type OrgRow = {
  id: string;
  plan: string;
  created_at: string;
  extra_accounts: number;
};
type KeyRow = {
  workspace_id: string;
  id: string;
  org_id: string;
  identity_id: string;
  name: string;
  accounts: AccountGrant[];
  account_scope?: KeyAccountScope;
  scopes: Scope[];
  destination_ids: string[];
  environment: "live" | "test";
  requests_per_minute: number;
  rows_per_month: number;
  max_concurrent: number;
  allowed_ips: string[];
  expires_at: string | null;
  revoked_at: string | null;
  suspended_at: string | null;
};

export async function audit(
  sql: Sql,
  p: Pick<
    Principal,
    "orgId" | "workspaceId" | "userId" | "keyId" | "identityId"
  >,
  action: string,
  resourceId?: string,
  details: Record<string, unknown> = {},
): Promise<void> {
  await recordAudit(sql, {
    orgId: p.orgId,
    workspaceId: p.workspaceId,
    userId: p.userId,
    actor: p.userId ?? p.keyId ?? p.identityId ?? "scheduler",
    action,
    resourceId,
    platform: typeof details.source === "string" ? details.source : undefined,
    accountId:
      typeof details.account_id === "string" ? details.account_id : undefined,
    outcome: typeof details.outcome === "string" ? details.outcome : undefined,
    before: details.before,
    after: details.after ?? details,
  });
  await sql`INSERT INTO data_audit(org_id,actor,action,resource_id,details) VALUES(${p.orgId},${p.userId ?? p.keyId ?? p.identityId ?? "scheduler"},${action},${resourceId ?? null},${JSON.stringify(details)}::jsonb)`;
}
export async function currentAccounts(
  sql: Sql,
  orgId: string,
  workspaceId?: string,
): Promise<AccountGrant[]> {
  const connections = await sql<{
    platform: AccountGrant["source"];
    account_ids: string[];
  }>`SELECT platform,account_ids FROM ad_connections WHERE org_id=${orgId} AND status='active'`;
  const grants = workspaceId
    ? await workspaceAccounts(sql, orgId, workspaceId)
    : null;
  return connections.flatMap((c) =>
    (c.account_ids ?? [])
      .filter(
        (id) =>
          !grants ||
          grants.some((g) => g.platform === c.platform && g.account_id === id),
      )
      .map((account_id) => ({
        source: c.platform,
        account_id,
      })),
  );
}
async function organization(sql: Sql, orgId: string): Promise<OrgRow> {
  const [org] =
    await sql<OrgRow>`SELECT id,plan,created_at,extra_accounts FROM orgs WHERE id=${orgId}`;
  if (!org)
    throw new DataError(
      "UNAUTHORIZED",
      "This organization is unavailable.",
      401,
    );
  return org;
}
function enforceCapacity(org: OrgRow, accounts: AccountGrant[]): void {
  const max = effectiveLimits(org.plan as Plan, {
    accounts: org.extra_accounts ?? 0,
    seats: 0,
  }).adAccounts;
  if (max !== null && accounts.length > max)
    throw new DataError(
      "OVER_CAPACITY",
      "The selected accounts exceed the current plan. Update the source selection.",
      403,
    );
}
export async function dashboardPrincipal(
  sql: Sql,
  orgId: string,
  userId: string,
  workspaceId = orgId,
): Promise<Principal> {
  const [membership] = await sql<{
    role: string;
  }>`SELECT role FROM memberships WHERE org_id=${orgId} AND user_id=${userId}`;
  if (!membership)
    throw new DataError(
      "UNAUTHORIZED",
      "This workspace membership is no longer active.",
      401,
    );
  let access;
  try {
    access = await workspaceAccess(sql, orgId, userId, workspaceId);
  } catch (e) {
    throw new DataError(
      "FORBIDDEN",
      e instanceof WorkspaceError ? e.message : "Workspace unavailable.",
      403,
    );
  }
  const org = await organization(sql, orgId),
    limits = limitsFor(org.plan),
    accounts = await currentAccounts(sql, orgId, workspaceId);
  return {
    workspaceId,
    permission: access.permission,
    orgId,
    userId,
    plan: org.plan,
    orgCreatedAt: String(org.created_at),
    extraAccounts: org.extra_accounts ?? 0,
    accounts,
    scopes: [...SCOPES],
    destinationIds: [],
    environment: "live",
    admin: membership.role === "owner" || membership.role === "admin",
    requestsPerMinute: limits.requestsPerMinute,
    rowsPerMonth: limits.rowsPerMonth ?? Number.MAX_SAFE_INTEGER,
    maxConcurrent: limits.concurrent,
  };
}
export async function keyPrincipal(
  sql: Sql,
  keyId: string,
  orgId?: string,
): Promise<Principal> {
  const [key] =
    await sql<KeyRow>`SELECT k.* FROM data_keys k JOIN data_identities i ON i.id=k.identity_id AND i.org_id=k.org_id
    WHERE k.id=${keyId} AND (${orgId ?? null}::uuid IS NULL OR k.org_id=${orgId ?? null}::uuid)
    AND k.revoked_at IS NULL AND k.suspended_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>now()) AND i.revoked_at IS NULL
    AND (i.kind='service' OR EXISTS(SELECT 1 FROM memberships m WHERE m.org_id=i.org_id AND m.user_id=i.user_id))`;
  if (!key)
    throw new DataError(
      "UNAUTHORIZED",
      "This API key is revoked, suspended, expired or unavailable.",
      401,
    );
  const org = await organization(sql, key.org_id),
    limits = limitsFor(org.plan);
  const current =
    key.environment === "test"
      ? DEMO_ACCOUNTS
      : await currentAccounts(sql, org.id, key.workspace_id);
  if (key.environment !== "test")
    enforceCapacity(org, await currentAccounts(sql, org.id));
  await requireServiceWorkspace(sql, org.id, key.workspace_id);
  const available = new Set(current.map(accountKey));
  return {
    orgId: org.id,
    workspaceId: key.workspace_id,
    permission: "write",
    keyId: key.id,
    identityId: key.identity_id,
    plan: org.plan,
    orgCreatedAt: String(org.created_at),
    extraAccounts: org.extra_accounts ?? 0,
    accounts:
      key.account_scope === "workspace"
        ? current
        : key.accounts.filter((a) => available.has(accountKey(a))),
    scopes: key.scopes,
    destinationIds: key.destination_ids,
    environment: key.environment,
    admin: false,
    requestsPerMinute: Math.min(
      key.requests_per_minute,
      limits.requestsPerMinute,
    ),
    rowsPerMonth: Math.min(Number(key.rows_per_month), limits.rowsPerMonth ?? Infinity),
    maxConcurrent: Math.min(key.max_concurrent, limits.concurrent),
  };
}
export async function identityPrincipal(
  sql: Sql,
  orgId: string,
  identityId: string,
): Promise<Principal> {
  const [identity] = await sql<{
    workspace_id: string;
    user_id: string | null;
    kind: string;
    id: string;
    allowed_accounts: AccountGrant[] | null;
  }>`SELECT id,workspace_id,user_id,kind,allowed_accounts FROM data_identities i WHERE org_id=${orgId} AND id=${identityId} AND revoked_at IS NULL
    AND (kind='service' OR EXISTS(SELECT 1 FROM memberships m WHERE m.org_id=i.org_id AND m.user_id=i.user_id ))`;
  if (!identity)
    throw new DataError(
      "UNAUTHORIZED",
      "The service identity is no longer active.",
      401,
    );
  const org = await organization(sql, orgId),
    limits = limitsFor(org.plan),
    accounts = await currentAccounts(sql, orgId, identity.workspace_id);
  if (identity.kind === "personal" && identity.user_id) {
    let access;
    try {
      access = await workspaceAccess(
        sql,
        orgId,
        identity.user_id,
        identity.workspace_id,
      );
    } catch {
      throw new DataError(
        "UNAUTHORIZED",
        "The job owner no longer has access to this workspace.",
        401,
      );
    }
    if (access.permission !== "write")
      throw new DataError(
        "READ_ONLY",
        "This job owner no longer has Read + Write access.",
        403,
      );
  } else await requireServiceWorkspace(sql, orgId, identity.workspace_id);
  enforceCapacity(org, await currentAccounts(sql, orgId));
  return {
    orgId,
    workspaceId: identity.workspace_id,
    permission: "write",
    userId:
      identity.kind === "personal"
        ? (identity.user_id ?? undefined)
        : undefined,
    identityId,
    plan: org.plan,
    orgCreatedAt: String(org.created_at),
    extraAccounts: org.extra_accounts ?? 0,
    accounts: identity.allowed_accounts
      ? accounts.filter((a) =>
          identity.allowed_accounts!.some(
            (g) => accountKey(g) === accountKey(a),
          ),
        )
      : accounts,
    scopes: [...SCOPES],
    destinationIds: [],
    environment: "live",
    admin: false,
    requestsPerMinute: limits.requestsPerMinute,
    rowsPerMonth: limits.rowsPerMonth ?? Number.MAX_SAFE_INTEGER,
    maxConcurrent: limits.concurrent,
  };
}
export async function authenticateKey(
  sql: Sql,
  token: string,
  ip: string | null,
): Promise<Principal> {
  if (!/^gma_(live|test)_[A-Za-z0-9_-]{43}$/.test(token))
    throw new DataError(
      "UNAUTHORIZED",
      "Provide a valid API key in the Authorization header.",
      401,
    );
  const [key] = await sql<{
    id: string;
    allowed_ips: string[];
  }>`SELECT id,allowed_ips FROM data_keys WHERE token_hash=${await sha256(token)}`;
  if (!key) throw new DataError("UNAUTHORIZED", "The API key is invalid.", 401);
  if (key.allowed_ips.length && (!ip || !key.allowed_ips.includes(ip)))
    throw new DataError(
      "IP_NOT_ALLOWED",
      "This network address is outside the key's allowed addresses.",
      403,
    );
  const p = await keyPrincipal(sql, key.id);
  await sql`UPDATE data_keys SET last_used_at=now() WHERE id=${key.id} AND (last_used_at IS NULL OR last_used_at<now()-interval '1 minute')`;
  return p;
}
export function requireAdmin(p: Principal): void {
  if (!p.admin || !p.userId)
    throw new DataError(
      "FORBIDDEN",
      "An administrator must manage Data access in the dashboard.",
      403,
    );
}
export async function createKey(
  sql: Sql,
  p: Principal,
  raw: unknown,
): Promise<{ id: string; key: string; prefix: string }> {
  requireAdmin(p);
  const input = keyInputSchema.parse(raw),
    limits = limitsFor(p.plan);
  requireGrantable(p, input.accounts, input.environment);
  if (input.destination_ids.length) {
    const ids = await sql<{
      id: string;
    }>`SELECT id FROM data_destinations WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND archived_at IS NULL AND id=ANY(${input.destination_ids}::uuid[])`;
    if (ids.length !== new Set(input.destination_ids).size)
      throw new DataError(
        "DESTINATION_NOT_ALLOWED",
        "Choose active destinations in this organization.",
        403,
      );
  }
  const secret = randomSecret(
      input.environment === "test" ? "gma_test_" : "gma_live_",
    ),
    prefix = secret.slice(0, 18);
  const id = crypto.randomUUID();
  const specification = {
    ...input,
    workspace_id: p.workspaceId ?? p.orgId,
    scopes: [...new Set(input.scopes)],
    requests_per_minute: Math.min(
      input.requests_per_minute,
      limits.requestsPerMinute,
    ),
    rows_per_month: Math.min(input.rows_per_month, limits.rowsPerMonth ?? Infinity),
    max_concurrent: Math.min(input.max_concurrent, limits.concurrent),
  };
  try {
    await sql`SELECT data_issue_workspace_key(${p.orgId}::uuid,${p.workspaceId ?? p.orgId}::uuid,${p.userId}::uuid,${id}::uuid,${await sha256(secret)},${prefix},${JSON.stringify(specification)}::jsonb,${limits.keys})`;
  } catch (e) {
    if (String(e).includes("DATA_KEY_LIMIT"))
      throw new DataError(
        "KEY_LIMIT",
        `This plan permits ${limits.keys} active API keys.`,
        409,
      );
    throw e;
  }
  await audit(sql, p, "key.created", id, {
    environment: input.environment,
    account_scope: input.account_scope,
    accounts: input.accounts.length,
  });
  return { id, key: secret, prefix };
}
function requireGrantable(
  p: Principal,
  accounts: AccountGrant[],
  environment: "live" | "test",
): void {
  const available = new Set(
    (environment === "test" ? DEMO_ACCOUNTS : p.accounts).map(accountKey),
  );
  if (accounts.some((a) => !available.has(accountKey(a))))
    throw new DataError(
      "ACCOUNT_NOT_ALLOWED",
      "Choose accounts currently selected for this organization.",
      403,
    );
  if (new Set(accounts.map(accountKey)).size !== accounts.length)
    throw new DataError("DUPLICATE_ACCOUNTS", "Each account must appear once.");
}
export async function updateKeyAccess(
  sql: Sql,
  p: Principal,
  id: string,
  raw: unknown,
) {
  requireAdmin(p);
  const input = keyAccessSchema.parse(raw);
  const [key] = await sql<
    Pick<KeyRow, "id" | "accounts" | "account_scope" | "environment">
  >`SELECT id,accounts,account_scope,environment FROM data_keys WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${id} AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())`;
  if (!key)
    throw new DataError("NOT_FOUND", "The active key was not found.", 404);
  const scope: KeyAccountScope =
    input.account_scope ?? (input.accounts ? "listed" : (key.account_scope ?? "listed"));
  const accounts = scope === "workspace" ? [] : (input.accounts ?? key.accounts);
  if (scope === "listed" && !accounts.length)
    throw new DataError(
      "ACCOUNTS_REQUIRED",
      'Choose at least one account, or use account_scope "workspace".',
      422,
    );
  if (input.accounts) requireGrantable(p, accounts, key.environment);
  const [updated] = await sql<{
    id: string;
    account_scope: KeyAccountScope;
    accounts: AccountGrant[];
  }>`UPDATE data_keys SET accounts=${JSON.stringify(accounts)}::jsonb,account_scope=${scope}
    WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${id} AND revoked_at IS NULL RETURNING id,account_scope,accounts`;
  if (!updated)
    throw new DataError("NOT_FOUND", "The active key was not found.", 404);
  await audit(sql, p, "key.access_changed", id, {
    before: { account_scope: key.account_scope ?? "listed", accounts: key.accounts },
    after: { account_scope: scope, accounts },
  });
  return updated;
}
export async function listKeys(sql: Sql, p: Principal) {
  requireAdmin(p);
  return sql`SELECT id,name,prefix,accounts,account_scope,scopes,destination_ids,allowed_ips,environment,requests_per_minute,rows_per_month,max_concurrent,expires_at,suspended_at,revoked_at,last_used_at,created_at
    FROM data_keys WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} ORDER BY created_at DESC LIMIT 100`;
}
export async function changeKey(
  sql: Sql,
  p: Principal,
  id: string,
  action: "suspend" | "resume" | "revoke",
) {
  requireAdmin(p);
  const rows =
    await sql`UPDATE data_keys SET suspended_at=CASE WHEN ${action}='suspend' THEN now() WHEN ${action}='resume' THEN NULL ELSE suspended_at END,
    revoked_at=CASE WHEN ${action}='revoke' THEN now() ELSE revoked_at END WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${id} AND revoked_at IS NULL RETURNING id`;
  if (!rows.length)
    throw new DataError("NOT_FOUND", "The active key was not found.", 404);
  if (action !== "resume") {
    await sql`UPDATE data_jobs SET state='blocked',error_code='KEY_DISABLED',error_message='The originating API key was disabled.',lease_token=NULL,lease_until=NULL WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND key_id=${id} AND state IN ('queued','running')`;
    await sql`UPDATE data_syncs SET paused_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND key_id=${id} AND paused_at IS NULL`;
  }
  await audit(sql, p, `key.${action}`, id);
}
export async function rotateKey(
  sql: Sql,
  p: Principal,
  id: string,
  overlapHours: number,
) {
  requireAdmin(p);
  if (!Number.isInteger(overlapHours) || overlapHours < 0 || overlapHours > 168)
    throw new DataError(
      "INVALID_OVERLAP",
      "Rotation overlap must be between 0 and 168 hours.",
    );
  const [old] =
    await sql<KeyRow>`SELECT * FROM data_keys WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${id} AND revoked_at IS NULL AND suspended_at IS NULL AND (expires_at IS NULL OR expires_at>now())`;
  if (!old)
    throw new DataError("NOT_FOUND", "The active key was not found.", 404);
  const secret = randomSecret(
      old.environment === "test" ? "gma_test_" : "gma_live_",
    ),
    next = {
      id: crypto.randomUUID(),
      key: secret,
      prefix: secret.slice(0, 18),
    };
  try {
    await sql`SELECT data_issue_workspace_key(${p.orgId}::uuid,${p.workspaceId ?? p.orgId}::uuid,${p.userId}::uuid,${next.id}::uuid,${await sha256(secret)},${next.prefix},'{}'::jsonb,${limitsFor(p.plan).keys},${id}::uuid,${overlapHours})`;
  } catch (e) {
    if (String(e).includes("DATA_KEY_NOT_FOUND"))
      throw new DataError("NOT_FOUND", "The active key was not found.", 404);
    throw e;
  }
  await audit(sql, p, "key.rotated", id, {
    replacement_id: next.id,
    overlap_hours: overlapHours,
  });
  return next;
}
export function monthPeriod(p: Principal, now = new Date()): string {
  return periodStart(new Date(p.orgCreatedAt), now).toISOString().slice(0, 10);
}
export async function reserveRequest(sql: Sql, p: Principal): Promise<void> {
  const now = new Date(),
    limits = limitsFor(p.plan);
  try {
    await sql`SELECT data_reserve_request(${p.orgId}::uuid,${p.keyId ? p.identityId : null}::uuid,${now.toISOString().slice(0, 16)},${monthPeriod(p)},${limits.requestsPerMinute},${p.requestsPerMinute},${limits.requestsPerMonth})`;
  } catch (error) {
    if (String(error).includes("DATA_REQUEST_LIMIT"))
      throw new DataError(
        "RATE_LIMITED",
        "The request allowance has been reached. Check usage and retry later.",
        429,
        60,
      );
    throw error;
  }
}

async function requireServiceWorkspace(
  sql: Sql,
  orgId: string,
  workspaceId: string,
) {
  const [row] =
    await sql`SELECT w.id FROM workspaces w JOIN orgs o ON o.id=w.org_id WHERE w.org_id=${orgId} AND w.id=${workspaceId} AND w.archived_at IS NULL`;
  if (!row)
    throw new DataError(
      "WORKSPACE_FORBIDDEN",
      "This workspace is archived or unavailable on the current plan.",
      403,
    );
}
export function requireWorkspaceWrite(p: Principal): void {
  if (p.permission === "read")
    throw new DataError(
      "READ_ONLY",
      "This workspace is read only. Ask an administrator for Read + Write access.",
      403,
    );
}

export function requireUserWrite(p: Principal): void {
  requireWorkspaceWrite(p);
  if (!p.userId || p.keyId)
    throw new DataError(
      "FORBIDDEN",
      "A signed-in workspace user must manage this resource.",
      403,
    );
}

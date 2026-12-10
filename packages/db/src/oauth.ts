export const OAUTH_SCOPES = ["mcp", "openid", "email"] as const;

export const READ_ONLY_SCOPE = "read_only";
export const PERSONAL_TOKEN_CLIENT = "personal_access_token";
export const PERSONAL_TOKEN_PREFIX = "gma_pat_";

export type OidcIdentity = {
  sub: string;
  email?: string;
  email_verified?: boolean;
};

export function normalizeOAuthScope(value?: string | null): string {
  const scopes = [...new Set((value ?? "mcp").trim().split(/\s+/).filter(Boolean))];
  if (!scopes.length || scopes.some(s => !(OAUTH_SCOPES as readonly string[]).includes(s)) ||
      (scopes.includes("email") && !scopes.includes("openid"))) {
    throw new Error("invalid_scope");
  }
  return OAUTH_SCOPES.filter(s => scopes.includes(s)).join(" ");
}

export function hasScope(scope: string, required: string) {
  return scope.split(" ").includes(required);
}

export function oidcClaims(identity: OidcIdentity, scope: string) {
  return {
    sub: identity.sub,
    ...(hasScope(scope, "email") && identity.email ? {
      email: identity.email,
      email_verified: identity.email_verified === true,
    } : {}),
  };
}

export function canonicalResource(value: string, issuer: string, paths?: readonly string[]): string | null {
  let url: URL, origin: string;
  try { url = new URL(value); origin = new URL(issuer).origin; } catch { return null; }
  if (url.origin !== origin || url.search || url.hash || value.includes("#") || url.username || url.password) return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (!path) return origin;
  if (paths ? !paths.includes(path) : !/^(?:\/[a-z0-9-]+)?\/mcp$/.test(path)) return null;
  return origin + path;
}

type ResourceSql = <T = Record<string, unknown>>(strings: TemplateStringsArray, ...values: unknown[]) => Promise<T[]>;

export const OAUTH_RESOURCE_SCHEMA_STATEMENTS: readonly string[] = [
  `ALTER TABLE mcp_auth_codes ADD COLUMN IF NOT EXISTS resource text`,
  `ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS resource text`,
];

let resourceSchemaKnown = false;
let resourceSchemaPending: Promise<boolean> | null = null;

export async function ensureOAuthResourceSchema(sql: ResourceSql): Promise<boolean> {
  if (resourceSchemaKnown) return true;
  resourceSchemaPending ??= (async () => {
    try {
      const [state] = await sql<{ n: number }>`SELECT count(*)::int AS n FROM information_schema.columns
        WHERE table_name IN ('mcp_auth_codes','mcp_tokens') AND column_name = 'resource'`;
      if (!(Number(state?.n) >= 2)) {
        for (const statement of OAUTH_RESOURCE_SCHEMA_STATEMENTS) {
          await sql(Object.assign([statement], { raw: [statement] }) as unknown as TemplateStringsArray);
        }
      }
      return (resourceSchemaKnown = true);
    } catch (error) {
      console.error("[oauth-resource] schema unavailable", error instanceof Error ? error.message : String(error));
      return false;
    }
  })();
  const ok = await resourceSchemaPending;
  if (!ok) resourceSchemaPending = null;
  return ok;
}

export function resetOAuthResourceSchemaCache(): void {
  resourceSchemaKnown = false;
  resourceSchemaPending = null;
}

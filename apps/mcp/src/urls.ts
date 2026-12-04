import type { Env } from "./types";

type UrlEnv = Pick<Env, "APP_BASE_URL" | "MCP_PUBLIC_URL" | "MCP_ISSUER">;

function trimmed(value: string | undefined): string | null {
  const clean = value?.trim().replace(/\/+$/, "");
  return clean ? clean : null;
}

export function appBaseUrl(env: UrlEnv): string {
  const base = trimmed(env.APP_BASE_URL);
  if (!base) throw new Error("APP_BASE_URL is not configured on this deployment.");
  return base;
}

export function appUrl(env: UrlEnv, path = ""): string | undefined {
  const base = trimmed(env.APP_BASE_URL);
  return base ? `${base}${path}` : undefined;
}

export function mcpIssuer(env: UrlEnv): string {
  const issuer = trimmed(env.MCP_ISSUER);
  if (issuer) return issuer;
  const pub = trimmed(env.MCP_PUBLIC_URL);
  if (pub) return new URL(pub).origin;
  throw new Error("MCP_ISSUER is not configured on this deployment.");
}

export function mcpPublicUrl(env: UrlEnv): string {
  return trimmed(env.MCP_PUBLIC_URL) ?? `${mcpIssuer(env)}/mcp`;
}

export function mcpOrigin(env: UrlEnv): string {
  return new URL(mcpPublicUrl(env)).origin;
}

export function deploymentOrigins(env: UrlEnv): string[] {
  const origins = new Set<string>();
  for (const value of [env.APP_BASE_URL, env.MCP_PUBLIC_URL, env.MCP_ISSUER]) {
    try { if (value) origins.add(new URL(value).origin); } catch { continue; }
  }
  return [...origins];
}

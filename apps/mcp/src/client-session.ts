import type { ClientSupport } from "./client";
import type { BoundAccount, Env } from "./types";

async function sessionKey(env: Env) {
  const material = env.TOKEN_ENCRYPTION_KEY ?? env.MCP_DEV_TOKEN;
  if (!material) return null;
  return crypto.subtle.importKey("raw", new TextEncoder().encode(`mcp-client-session:${material}`),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function message(payload: string, account: BoundAccount) {
  return new TextEncoder().encode(`${account.orgId}:${account.clerkUserId}:${payload}`);
}

export async function createClientSession(support: ClientSupport, account: BoundAccount, env: Env): Promise<string | null> {
  const key = await sessionKey(env);
  if (!key) return null;
  const payload = `${crypto.randomUUID()}.${support.ui ? "ui" : "text"}`;
  const signature = await crypto.subtle.sign("HMAC", key, message(payload, account));
  return `${payload}.${Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export async function readClientSession(value: string, account: BoundAccount, env: Env): Promise<ClientSupport | null> {
  const match = /^([0-9a-f-]{36}\.(ui|text))\.([0-9a-f]{64})$/.exec(value);
  const key = await sessionKey(env);
  if (!key || !match) return null;
  const bytes = Uint8Array.from(match[3].match(/../g)!, (hex) => parseInt(hex, 16));
  if (!await crypto.subtle.verify("HMAC", key, bytes, message(match[1], account))) return null;
  return { ui: match[2] === "ui" };
}

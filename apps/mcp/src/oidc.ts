import { mcpIssuer } from "./urls";
import { oidcClaims, type OidcIdentity } from "@get-mcp-ads/db/oauth";
import type { Env } from "./types";

type SigningJwk = JsonWebKey & { kid: string };

function signingJwk(env: Env): SigningJwk {
  const key = JSON.parse(env.OIDC_SIGNING_JWK ?? "null") as SigningJwk | null;
  if (!key || key.kty !== "RSA" || !key.kid || !key.n || !key.e || !key.d) {
    throw new Error("OIDC signing key unavailable");
  }
  return key;
}

export function oidcEnabled(env: Env): boolean {
  try { signingJwk(env); return true; } catch { return false; }
}

export function oidcJwks(env: Env) {
  const { kid, n, e } = signingJwk(env);
  return { keys: [{ kty: "RSA", kid, n, e, alg: "RS256", use: "sig" }] };
}

function encode(value: Uint8Array): string {
  return btoa(String.fromCharCode(...value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function signIdToken(env: Env, input: {
  identity: OidcIdentity; scope: string; clientId: string; nonce?: string | null;
}) {
  const jwk = signingJwk(env);
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const body = {
    ...oidcClaims(input.identity, input.scope),
    iss: mcpIssuer(env),
    aud: input.clientId,
    iat: now, exp: now + 300,
    ...(input.nonce ? { nonce: input.nonce } : {}),
  };
  const segment = (value: unknown) => encode(new TextEncoder().encode(JSON.stringify(value)));
  const message = `${segment({ alg: "RS256", kid: jwk.kid, typ: "JWT" })}.${segment(body)}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(message));
  return `${message}.${encode(new Uint8Array(signature))}`;
}

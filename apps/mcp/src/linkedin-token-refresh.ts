import { decryptToken } from "./crypto";

export async function renewLinkedInViaWeb(orgId: string, connectionId: string, key: string, appBaseUrl?: string) {
  if (!appBaseUrl) throw new Error("LinkedIn token renewal origin is not configured (APP_BASE_URL).");
  const url = new URL("/api/internal/linkedin-token", appBaseUrl);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("LinkedIn token renewal origin is invalid.");
  if (!/^[0-9a-f]{64}$/i.test(key.trim())) throw new Error("LinkedIn renewal signing configuration is invalid.");
  const keyBytes = Uint8Array.from(key.trim().match(/../g)!, byte => parseInt(byte, 16));
  const timestamp = String(Date.now());
  const body = JSON.stringify({ orgId, connectionId });
  const signingKey = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", signingKey,
    new TextEncoder().encode(`linkedin-token-refresh:v1:${timestamp}:${body}`))), byte => byte.toString(16).padStart(2, "0")).join("");
  const response = await fetch(url, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000),
    headers: { "content-type": "application/json", "x-gma-timestamp": timestamp, "x-gma-signature": signature }, body,
  });
  if (!response.ok) throw new Error(response.status === 409 ? "LinkedIn authorization changed or is being renewed. Retry shortly." : "LinkedIn authorization could not be renewed. Reconnect LinkedIn Ads in Sources.");
  const result = await response.json() as { encryptedAccessToken?: unknown; allowedAccountIds?: unknown; scope?: unknown };
  if (typeof result.encryptedAccessToken !== "string" || !Array.isArray(result.allowedAccountIds) || result.allowedAccountIds.some(id => typeof id !== "string" || !/^\d+$/.test(id)) || typeof result.scope !== "string")
    throw new Error("LinkedIn renewal returned an invalid response.");
  return { accessToken: await decryptToken(result.encryptedAccessToken, key), allowedAccountIds: result.allowedAccountIds as string[], scope: result.scope };
}

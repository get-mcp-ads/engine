import { randomBytes, timingSafeEqual } from "node:crypto";
import { decryptToken, encryptToken } from "@get-mcp-ads/db/crypto";
import type { BingEnvironment, BingIdentity } from "../../../mcp/src/sources/bing_ads/client";
export const MICROSOFT_COOKIE = "gma_microsoft_oauth";
export const MICROSOFT_RETURN_COOKIE = "gma_microsoft_return";
export function createMicrosoftSession(orgId: string, userId: string, identity: BingIdentity, key: string, environment: BingEnvironment = "sandbox", connectionId?: string) {
  if (!["sandbox", "production"].includes(environment)) throw new Error("microsoft_invalid_environment");
  const session = { connectionId, orgId, userId, identity, environment, expires: Date.now() + 600000, state: randomBytes(32).toString("base64url"), verifier: randomBytes(48).toString("base64url") };
  return { ...session, cookie: encryptToken(JSON.stringify(session), key) };
}
export function consumeMicrosoftSession(cookie: string, state: string, orgId: string, userId: string, key: string) {
  const s = JSON.parse(decryptToken(cookie, key));
  if (s.orgId !== orgId || s.userId !== userId || !["sandbox", "production"].includes(s.environment) || !["Google", "Microsoft"].includes(s.identity) || typeof s.expires !== "number" || s.expires < Date.now() || s.expires > Date.now() + 600000 || typeof s.state !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(state) || s.state.length !== state.length || !timingSafeEqual(Buffer.from(s.state), Buffer.from(state)) || typeof s.verifier !== "string" || !/^[A-Za-z0-9_-]{64}$/.test(s.verifier)) throw new Error("microsoft_invalid_oauth_session");
  return s as { connectionId?:string; identity: BingIdentity; verifier: string; environment: BingEnvironment };
}

import { AsyncLocalStorage } from "node:async_hooks";
import { NO_REDIRECT, refuseRedirect } from "../../redirects";
export type SnapConfig = {
  accessToken: string;
  orgId?: string;
  jobSigningKey?: string;
  mediaOrigin?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  onTokenRefresh?: (t: {
    accessToken: string;
    refreshToken?: string;
    expiresIn?: number;
  }) => Promise<void>;
};
export type Row = Record<string, any>;
export const plural = (kind: string) =>
  kind === "media" ? "media" : kind + "s";
export const BASE = "https://adsapi.snapchat.com/v1";
export function rows(data: Row, plural: string, singular: string): Row[] {
  return (data[plural] ?? []).map((r: Row) => r[singular]).filter(Boolean);
}
const calls = new AsyncLocalStorage<{ wrote: boolean }>();
export const trackSnapCall = <T>(run: () => Promise<T>) => calls.run({ wrote: false }, run);
export class SnapRateLimited extends Error {
  constructor(readonly retryAt: string, readonly afterWrite: boolean) { super(`Snapchat refused this request for its rate limit (HTTP 429). Send it again after ${retryAt}.`); }
}
export function snapRateLimitedResult(e: SnapRateLimited) {
  return { isError: true as const, content: [{ type: "text" as const, text: JSON.stringify({ error: `${e.message} Nothing was created or changed.`, applied: false, outcome: "rate_limited", retryAt: e.retryAt, retrySafe: true }) }], _meta: { providerNotApplied: "rate_limited", providerRetryAt: e.retryAt } };
}
export class SnapValidationRejection extends Error {}
export class SnapClient {
  constructor(readonly config: SnapConfig) {}
  async request(
    path: string,
    method = "GET",
    body?: unknown,
    retry = true,
    originPath = false,
  ): Promise<Row> {
    if (!path.startsWith("/") || path.includes("..") || path.includes("://"))
      throw new Error("Invalid Snap API path.");
    if (
      originPath &&
      !/^\/(?:[a-z]{2,16}\/)?v1\/media\/[0-9a-f-]{36}\/multipart-upload-v2\?action=(ADD|FINALIZE)$/.test(
        path,
      )
    )
      throw new Error("Invalid regional upload path.");
    const call = calls.getStore(), wroteBefore = call?.wrote ?? true;
    if (call && method !== "GET") call.wrote = true;
    const response = await fetch(
      (originPath ? "https://adsapi.snapchat.com" : BASE) + path,
      {
        method,
        redirect: NO_REDIRECT,
        signal: AbortSignal.timeout(30_000),
        headers: {
          Authorization: `Bearer ${this.config.accessToken}`,
          ...(body instanceof FormData
            ? {}
            : {
                "Content-Type":
                  method === "PATCH"
                    ? "application/json-patch+json"
                    : "application/json",
              }),
        },
        ...(body
          ? { body: body instanceof FormData ? body : JSON.stringify(body) }
          : {}),
      },
    );
    refuseRedirect(response, "Snapchat");
    if (response.status === 429) {
      await response.body?.cancel();
      if (call) call.wrote = wroteBefore;
      const wait = Number(response.headers.get("retry-after"));
      throw new SnapRateLimited(new Date(Date.now() + Math.min(600, Math.max(10, Number.isFinite(wait) ? wait : 60)) * 1000).toISOString(), wroteBefore);
    }
    if (
      response.status === 401 &&
      retry &&
      this.config.refreshToken &&
      this.config.clientId &&
      this.config.clientSecret
    ) {
      const refreshed = await fetch(
        "https://accounts.snapchat.com/login/oauth2/access_token",
        {
          method: "POST",
          redirect: NO_REDIRECT,
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: this.config.refreshToken,
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
          }),
        },
      );
      refuseRedirect(refreshed, "Snapchat OAuth");
      const token = await refreshed.json().catch(() => null) as Row | null;
      if (!refreshed.ok || !token?.access_token)
        throw new Error("Snap authorization expired. Reconnect Snapchat Ads.");
      await this.config.onTokenRefresh?.({
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        expiresIn: token.expires_in,
      });
      this.config.accessToken = token.access_token;
      this.config.refreshToken =
        token.refresh_token ?? this.config.refreshToken;
      return this.request(path, method, body, false, originPath);
    }
    if (response.status === 401)
      throw new Error('Snap authorization expired. Reconnect Snapchat Ads.');
    const data = await response.json().catch(() => null) as Row | null;
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new Error(`Snap API ${response.status}: response was not a JSON object. Preserve any dispatched write for reconciliation.`);
    const errors = Object.values(data)
      .flatMap((v) => (Array.isArray(v) ? v : []))
      .filter(
        (v: Row) =>
          v?.sub_request_status &&
          v.sub_request_status.toUpperCase() !== "SUCCESS",
      );
    if (
      !response.ok ||
      (data.request_status &&
        data.request_status.toUpperCase() !== "SUCCESS") ||
      errors.length
    ) {
      const text = `Snap API ${response.status}: ${JSON.stringify({ request_id: data.request_id, code: data.error_code, message: data.debug_message ?? data.display_message, errors: errors.map((v: Row) => v.sub_request_error_reason) }).slice(0, 1600)}`;
      const entry = body && !(body instanceof FormData) ? Object.entries(body as Row) : [];
      const collection = entry && entry.length === 1 ? entry[0][0] : undefined;
      const singular = collection === 'media' ? collection : collection?.slice(0, -1);
      if (method === 'POST' && response.status < 500 && collection && singular && Array.isArray((body as Row)[collection]) && (body as Row)[collection].length === 1
        && Array.isArray(data[collection]) && data[collection].length === 1 && errors.length === 1
        && !data[collection][0][singular] && /^Error code: E\d{4,5},/.test(errors[0].sub_request_error_reason ?? ''))
        throw new SnapValidationRejection(text);
      if (method === 'POST' && body instanceof FormData && response.status >= 400 && response.status < 500 && typeof data.error_code === 'string' && /^E\d{4,5}$/.test(data.error_code))
        throw new SnapValidationRejection(text);
      throw new Error(text);
    }
    return data;
  }
  async entity(kind: string, id: string, account: string): Promise<Row> {
    const collection = plural(kind);
    const value = rows(
      await this.request(`/${collection}/${id}${kind === "adsquad" ? "?return_placement_v2=true" : ""}`),
      collection,
      kind,
    )[0];
    if (!value || String(value.id) !== id) throw new Error(`Snap ${kind} read returned a missing or different entity ID.`);
    let owner = value.ad_account_id;
    if (kind === "adaccount") owner = value.id;
    if (kind === "adsquad")
      owner = (await this.entity("campaign", value.campaign_id, account))
        .ad_account_id;
    if (kind === "ad") {
      await this.entity("adsquad", value.ad_squad_id, account);
      owner = account;
    }
    if (owner !== account)
      throw new Error(
        "Snap entity does not belong to the selected ad account.",
      );
    return value;
  }
}

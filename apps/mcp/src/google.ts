import { googleOAuthClientOf, googleOAuthCredentials, reportGoogleRefreshFailure, type GoogleRefreshFailureHook } from "@get-mcp-ads/db/google-oauth";
import { decryptToken } from "./crypto";
import type { Env } from "./types";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ADS_API_VERSION = "v26";

export class GoogleError extends Error {
  constructor(readonly detail: string) {
    super(detail);
  }
}

async function readJson(response: Response, context: string): Promise<unknown> {
  const text = await response.text();
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new GoogleError(`${context}: unreadable response (${text.slice(0, 160)})`);
  }
  if (!response.ok) {
    const p = payload as { error?: { message?: string } | string; error_description?: string };
    const message =
      (typeof p.error === "object" ? p.error?.message : p.error) ??
      p.error_description ??
      response.statusText;
    throw new GoogleError(`${context}: ${message}`);
  }
  return payload;
}

export async function googleAccessToken(
  env: Env,
  encryptedRefreshToken: string,
  metadata?: Record<string, unknown> | null,
  onRefreshFailure?: GoogleRefreshFailureHook,
): Promise<string> {
  const issuer = googleOAuthClientOf(metadata);
  const credentials = issuer ? googleOAuthCredentials(env, issuer) : null;
  const key = env.TOKEN_ENCRYPTION_KEY;
  if (!credentials || !key) {
    throw new GoogleError("Google credentials are missing from the worker configuration.");
  }

  const refreshToken = await decryptToken(encryptedRefreshToken, key);

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
    }),
  });

  if (!response.ok) {
    const body = await response.clone().json().catch(() => null);
    await reportGoogleRefreshFailure(onRefreshFailure, body);
  }
  const payload = (await readJson(response, "Google token refresh")) as {
    access_token?: string;
  };
  if (!payload.access_token) throw new GoogleError("Google did not return an access token.");
  return payload.access_token;
}

export type GscSite = { siteUrl: string; permissionLevel: string };

export async function gscListSites(accessToken: string): Promise<GscSite[]> {
  const response = await fetch("https://searchconsole.googleapis.com/webmasters/v3/sites", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const payload = (await readJson(response, "Search Console sites list")) as {
    siteEntry?: GscSite[];
  };
  return payload.siteEntry ?? [];
}

export async function gscQuery(
  accessToken: string,
  siteUrl: string,
  input: { startDate: string; endDate: string; dimensions?: string[]; rowLimit?: number },
): Promise<unknown> {
  const response = await fetch(
    `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        startDate: input.startDate,
        endDate: input.endDate,
        dimensions: input.dimensions ?? ["query"],
        rowLimit: Math.min(input.rowLimit ?? 25, 100),
      }),
    },
  );
  return readJson(response, "Search Console queries");
}

export async function ga4ListProperties(accessToken: string): Promise<unknown> {
  const response = await fetch(
    "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200",
    { headers: { authorization: `Bearer ${accessToken}` } },
  );
  return readJson(response, "GA4 properties list");
}

export async function ga4RunReport(
  accessToken: string,
  propertyId: string,
  input: { startDate: string; endDate: string; dimensions?: string[]; metrics?: string[] },
): Promise<unknown> {
  const id = propertyId.replace(/^properties\//, "");
  const response = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: input.startDate, endDate: input.endDate }],
        dimensions: (input.dimensions ?? ["sessionDefaultChannelGroup"]).map((name) => ({ name })),
        metrics: (input.metrics ?? ["sessions", "totalUsers", "conversions"]).map((name) => ({
          name,
        })),
        limit: 50,
      }),
    },
  );
  return readJson(response, "GA4 report");
}

function adsHeaders(accessToken: string, env: Env, loginCustomerId?: string) {
  const developerToken = env.ADS_GOOGLE_DEVELOPER_TOKEN;
  if (!developerToken) {
    throw new GoogleError(
      "ADS_GOOGLE_DEVELOPER_TOKEN is missing: the Google Ads API requires it in addition to OAuth.",
    );
  }
  const headers: Record<string, string> = {
    authorization: `Bearer ${accessToken}`,
    "developer-token": developerToken,
    "content-type": "application/json",
  };
  if (loginCustomerId) headers["login-customer-id"] = loginCustomerId.replace(/-/g, "");
  return headers;
}

export async function adsListAccessibleCustomers(
  accessToken: string,
  env: Env,
): Promise<string[]> {
  const response = await fetch(
    `https://googleads.googleapis.com/${ADS_API_VERSION}/customers:listAccessibleCustomers`,
    { headers: adsHeaders(accessToken, env) },
  );
  const payload = (await readJson(response, "Google Ads accessible customers")) as {
    resourceNames?: string[];
  };
  return (payload.resourceNames ?? []).map((r) => r.replace("customers/", ""));
}

export async function adsSearch(
  accessToken: string,
  env: Env,
  customerId: string,
  query: string,
  loginCustomerId?: string,
): Promise<unknown> {
  const id = customerId.replace(/-/g, "");
  const response = await fetch(
    `https://googleads.googleapis.com/${ADS_API_VERSION}/customers/${id}/googleAds:search`,
    {
      method: "POST",
      headers: adsHeaders(accessToken, env, loginCustomerId),
      body: JSON.stringify({ query, pageSize: 100 }),
    },
  );
  return readJson(response, "Google Ads query");
}

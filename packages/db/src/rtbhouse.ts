export const RTB_BASE = "https://api.panel.rtbhouse.com/v5";
export const RTB_TOKEN_PAGE = "https://panel.rtbhouse.com/user/api-tokens";
export const RTB_ROTATION_WINDOW_MS = 4 * 86_400_000; // Official SDK api_tokens/managers.py.

export class RtbHouseError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export type RtbAdvertiser = { hash: string; name: string; status: string; currency?: string; features?: { enabled?: string[] } };
export type RtbCampaign = { hash: string; name: string; status: string; isEditable: boolean };
export type RtbTokenDetails = { expiresAt: string };

const BASIC_PREFIX = "rtb-basic-v1:";
export function rtbAuthMethod(credential: string): "basic" | "api_token" {
  return credential.startsWith(BASIC_PREFIX) ? "basic" : "api_token";
}
export function encodeRtbBasicCredentials(username: string, password: string): string {
  return BASIC_PREFIX + JSON.stringify({ username, password });
}
function authorization(credential: string): string {
  if (rtbAuthMethod(credential) === "api_token") return `Bearer ${credential}`;
  try {
    const { username, password } = JSON.parse(credential.slice(BASIC_PREFIX.length));
    if (typeof username !== "string" || !username || username.includes(":") || typeof password !== "string" || !password) throw new Error();
    const bytes = new TextEncoder().encode(`${username}:${password}`);
    return `Basic ${btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))}`;
  } catch {
    throw new RtbHouseError(401, "Reconnect RTB House in Sources: the saved credentials could not be read.");
  }
}

export class RtbHouseClient {
  constructor(private readonly credential: string) {}

  async request<T>(path: string, query: Record<string, string | undefined> = {}, method = "GET", body?: unknown): Promise<T> {
    const url = new URL(RTB_BASE + path);
    for (const [key, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(key, value);
    const authHeader = authorization(this.credential);
    let response: Response;
    try {
      response = await fetch(url, {
        method, redirect: "manual", cache: "no-store",
        headers: { Authorization: authHeader, Accept: "application/json", "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(25_000),
      });
    } catch (error) {
      const timeout = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
      throw new RtbHouseError(0, (timeout ? "RTB House did not respond within 25 seconds." : "The RTB House request failed before a response was received.") +
        (method === "GET" ? " Retry the read later." : " Read the current status before retrying the change."));
    }
    if (response.status >= 300 && response.status < 400) throw new RtbHouseError(response.status, "RTB House returned an unexpected redirect. The request was not followed; credentials were not forwarded.");
    if (!response.ok) {
      const messages: Record<number, string> = {
        400: "RTB House rejected these parameters. Check the metric/dimension combination and date range.",
        401: rtbAuthMethod(this.credential) === "basic"
          ? "RTB House could not verify your email and password. Check your credentials and API access. If two-factor authentication is enabled, use an API token."
          : "Your RTB House token is invalid, expired or revoked. Reconnect RTB House in Sources.",
        403: "This RTB House connection does not have permission for this operation. Check your RTB House API and advertiser access.",
        404: "This RTB House resource is unavailable to the connected account.",
        429: "RTB House is limiting requests. Wait before retrying.",
      };
      let invalidFields = "";
      if (response.status === 400) {
        const payload = await response.json().catch(() => null) as { errors?: Record<string, unknown> } | null;
        const known = ["dayFrom", "dayTo", "groupBy", "metrics", "countConvention", "utcOffsetHours", "subcampaigns", "activeOnly", "limit", "isActive", "name"];
        const fields = known.filter(key => Object.prototype.hasOwnProperty.call(payload?.errors ?? {}, key));
        if (fields.length) invalidFields = ` Rejected parameters: ${fields.join(", ")}.`;
      }
      throw new RtbHouseError(response.status, (messages[response.status] ?? `RTB House returned HTTP ${response.status}. Read the current status before retrying a change.`) + invalidFields);
    }
    let payload: { status?: string; data?: T };
    try { payload = await response.json() as typeof payload; }
    catch { throw new RtbHouseError(502, "RTB House returned an unreadable response."); }
    if (payload.status !== "ok" || payload.data === undefined) throw new RtbHouseError(502, "RTB House did not confirm the operation.");
    return payload.data;
  }

  advertisers() { return this.request<RtbAdvertiser[]>("/advertisers"); }
  advertiser(id: string) { return this.request<RtbAdvertiser>(`/advertisers/${encodeURIComponent(id)}`); }
  campaigns(id: string) { return this.request<RtbCampaign[]>(`/advertisers/${encodeURIComponent(id)}/campaigns`); }
  tokenDetails() { return this.request<RtbTokenDetails>("/tokens/current"); }
  rotate() { return this.request<RtbTokenDetails & { token: string }>("/tokens/current/rotate", {}, "POST"); }
}

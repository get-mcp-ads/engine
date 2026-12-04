import { z } from "zod";
import { xRateLimited, xRetryAfterSeconds } from "@get-mcp-ads/db/x-ads";
import type { ToolShape } from "../../registry";
import type { XAdsConfig } from "./tools";

type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void };
type Row = Record<string, any>;
const ok = (data: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(data) }], ...(isError ? { isError: true } : {}) });
const xId = z.string().regex(/^[a-zA-Z0-9]+$/).max(64);
const userId = z.string().regex(/^\d{1,20}$/);
const handle = z.string().trim().transform(v => v.replace(/^@/, "")).pipe(z.string().regex(/^[A-Za-z0-9_]{1,15}$/, "An X handle is 1 to 15 letters, digits or underscores."));
const has = (config: XAdsConfig, scope: string) => Boolean(config.scope?.split(" ").includes(scope));
export const X_USER_SCOPES = ["users.read", "tweet.read"] as const;
const canReadUsers = (config: XAdsConfig) => X_USER_SCOPES.every(s => has(config, s));

async function getJson(token: string, url: string): Promise<{ data: Row } | { refusal: ReturnType<typeof ok> | ReturnType<typeof xRateLimited> }> {
  let response: Response;
  try {
    response = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(25_000), headers: { Authorization: `Bearer ${token}` } });
  } catch { return { refusal: ok({ error: "X did not answer this read. Try again." }, true) }; }
  if (response.status === 429) { await response.body?.cancel(); return { refusal: xRateLimited(xRetryAfterSeconds(response.headers)) }; }
  let data: Row | null = null;
  try { data = JSON.parse((await response.text()).slice(0, 1_000_000).split(token).join("[REDACTED]")); } catch { data = null; }
  if (!response.ok) {
    const detail = [...(Array.isArray(data?.errors) ? data!.errors : [])].map(e => String(e?.message ?? e?.detail ?? e?.code ?? "")).filter(Boolean).join(" ").slice(0, 500);
    const error = response.status === 401 ? "X Ads authorization expired or was revoked. Reconnect X Ads in Sources."
      : response.status === 402 ? "X API credits depleted (HTTP 402). Add developer API credits in console.x.com; advertising budget is separate."
      : response.status === 403 ? "X denied this read for this authorization. Check the account's permissions."
      : `X returned HTTP ${response.status}.`;
    return { refusal: ok({ error: detail ? `${error} ${detail}` : error, status: response.status }, true) };
  }
  if (!data || typeof data !== "object") return { refusal: ok({ error: "X returned an unreadable answer." }, true) };
  return { data };
}

export function registerXUsers(c: Collector, config: XAdsConfig) {
  const promotableShape = {
    account_id: xId.describe("X Ads account ID selected in Sources."),
    count: z.number().int().min(1).max(1000).optional().describe("Records per page, 1 to 1000 (X's default is 200)."),
    cursor: z.string().max(200).optional().describe("next_cursor from a previous page."),
    promotable_user_ids: z.array(xId).min(1).max(200).optional().describe("Only these promotable user records (their id, not user_id), up to 200."),
  };
  const promotable = z.object(promotableShape).strict();
  c.tool("x_ads_list_promotable_users", "List the X users this ads account may promote or post as: each record's user_id is the as_user_id of x_ads_create_ad_post and a FOLLOWERS_OF_USER targeting value. FULL users can post and promote; RETWEETS_ONLY users can only have existing posts promoted. Usernames are added when the connection can read users.", promotableShape, async raw => {
    const a = promotable.parse(raw);
    if (!config.allowedAccountIds?.includes(a.account_id)) throw new Error("This X Ads account is not selected.");
    if (!has(config, "ads.read")) throw new Error("Reconnect X Ads with ads.read permission.");
    const query = new URLSearchParams({ ...(a.count ? { count: String(a.count) } : {}), ...(a.cursor ? { cursor: a.cursor } : {}), ...(a.promotable_user_ids ? { promotable_user_ids: a.promotable_user_ids.join(",") } : {}) });
    const read = await getJson(config.accessToken, `https://ads-api.x.com/12/accounts/${a.account_id}/promotable_users${query.size ? `?${query}` : ""}`);
    if ("refusal" in read) return read.refusal;
    const rows: Row[] = Array.isArray(read.data.data) ? read.data.data : [];
    const users = rows.filter(r => r && r.deleted !== true).map(r => ({ id: String(r.id), user_id: String(r.user_id), promotable_user_type: r.promotable_user_type ?? null }));
    let names: Map<string, Row> | undefined, note: string | undefined;
    if (users.length && canReadUsers(config)) {
      const ids = [...new Set(users.map(u => u.user_id).filter(id => userId.safeParse(id).success))].slice(0, 100);
      const lookup = ids.length ? await getJson(config.accessToken, `https://api.x.com/2/users?ids=${ids.join(",")}&user.fields=protected`) : undefined;
      if (lookup && "data" in lookup && Array.isArray(lookup.data.data)) names = new Map(lookup.data.data.map((u: Row) => [String(u.id), u]));
      else note = "X did not return the usernames of these users; their user_id values are complete.";
    } else if (users.length) note = `Usernames need the ${X_USER_SCOPES.join(" and ")} permissions, which this X Ads connection does not hold. The user_id values are complete.`;
    return ok({ data: users.map(u => ({ ...u, ...(names?.has(u.user_id) ? { username: names.get(u.user_id)!.username, name: names.get(u.user_id)!.name } : {}) })),
      next_cursor: read.data.next_cursor ?? null, account_id: a.account_id, ...(note ? { note } : {}) });
  });

  const lookupShape = { usernames: z.array(handle).min(1).max(100).describe("X handles, with or without @, up to 100.") };
  const lookup = z.object(lookupShape).strict();
  c.tool("x_ads_lookup_users", "Resolve X handles to numeric user IDs, for follower look-alike targeting (add_targeting_criterion with targeting_type FOLLOWERS_OF_USER and the ID as targeting_value). Needs the users.read and tweet.read permissions on the X connection; without them it says so and names what works instead. Each lookup uses X developer API credits.", lookupShape, async raw => {
    const a = lookup.parse(raw);
    if (!config.allowedAccountIds?.length) throw new Error("Select X Ads accounts in Sources first.");
    if (!canReadUsers(config)) return ok({ applied: false, outcome: "not_permitted", missing_scopes: X_USER_SCOPES.filter(s => !has(config, s)),
      error: `Resolving handles uses X's user lookup, which needs the ${X_USER_SCOPES.join(" and ")} permissions. This X Ads connection holds ${config.scope || "no scope"}, so nothing was requested from X.`,
      instead: "For this ads account's own handles, call x_ads_list_promotable_users: its user_id values are valid targeting values. For other accounts, ask the person for the numeric user ID of each handle." }, true);
    const usernames = [...new Set(a.usernames)];
    const read = await getJson(config.accessToken, `https://api.x.com/2/users/by?usernames=${usernames.join(",")}&user.fields=protected`);
    if ("refusal" in read) return read.refusal;
    const found: Row[] = Array.isArray(read.data.data) ? read.data.data : [];
    const known = new Set(found.map(u => String(u.username).toLowerCase()));
    return ok({ data: found.map(u => ({ id: String(u.id), username: u.username, name: u.name, protected: u.protected === true })),
      not_found: usernames.filter(u => !known.has(u.toLowerCase())),
      targeting: "Use id as targeting_value with targeting_type FOLLOWERS_OF_USER to reach people like this account's followers." });
  });
}

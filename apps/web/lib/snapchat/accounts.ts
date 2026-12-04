import type { AvailableAccount } from "../platform-accounts";
const ORIGIN = "https://adsapi.snapchat.com";
type Entity = { id: string; name?: string; currency?: string; test?: boolean };
async function list(path: string, collection: string, singular: string, token: string): Promise<Entity[]> {
  let next: string | null = ORIGIN + path;
  const resource = new URL(next).pathname;
  const seen = new Set<string>();
  const result = new Map<string, Entity>();
  while (next) {
    const target: URL = new URL(next);
    if (target.origin !== ORIGIN || target.pathname !== resource || target.username || target.password || target.hash) throw new Error("snapchat_unsafe_pagination");
    if (seen.has(next) || seen.size >= 100) throw new Error("snapchat_pagination_limit");
    seen.add(next);
    const response: Response = await fetch(target, { headers: { authorization: `Bearer ${token}` }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`snapchat_http_${response.status}`);
    const body: Record<string, unknown> = await response.json();
    const wrappers = body[collection];
    if ((body.request_status && body.request_status !== "SUCCESS") || !Array.isArray(wrappers)) throw new Error("snapchat_invalid_discovery");
    for (const wrapper of wrappers) {
      const entity = wrapper?.[singular];
      if ((wrapper.sub_request_status && wrapper.sub_request_status !== "SUCCESS") || typeof entity?.id !== "string" || !entity.id) throw new Error("snapchat_incomplete_discovery");
      result.set(entity.id, entity);
    }
    const link: unknown = (body.paging as {next_link?: unknown} | undefined)?.next_link;
    if (link != null && typeof link !== "string") throw new Error("snapchat_invalid_pagination");
    next = typeof link === "string" && link ? link : null;
  }
  return [...result.values()];
}
export async function listSnapchatAccounts(token: string): Promise<AvailableAccount[]> {
  const organizations = await list("/v1/me/organizations", "organizations", "organization", token);
  const found: AvailableAccount[] = [];
  for (const org of organizations) {
    found.push({ id: org.id, label: org.name || org.id, manager: true });
    const accounts = await list(`/v1/organizations/${encodeURIComponent(org.id)}/adaccounts?limit=1000`, "adaccounts", "adaccount", token);
    for (const account of accounts) {
      const detail = typeof account.test === "boolean" ? account : (await list(`/v1/adaccounts/${encodeURIComponent(account.id)}`, "adaccounts", "adaccount", token)).find(a => a.id === account.id);
      if (!detail) throw new Error("snapchat_account_not_returned");
      found.push({ id: account.id, label: account.name || account.id, currency: account.currency, parentId: org.id,
        detail: account.id + (detail.test === true ? " · Test account" : detail.test === false ? " · Production account" : " · Environment not returned") });
    }
  }
  return found;
}

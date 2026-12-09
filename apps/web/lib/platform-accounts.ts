import { OpenAIAdsClient } from "@get-mcp-ads/db/openai-ads";
import { AmazonAdsClient } from "@get-mcp-ads/db/amazon-ads";
import { AppleAdsClient } from "@get-mcp-ads/db/apple-ads";
import { listLinkedInAccounts } from "./linkedin-accounts";
import { listSnapchatAccounts } from "./snapchat/accounts";
import { listRedditAccounts } from "./reddit/client";

import { XAdsClient } from "@get-mcp-ads/db/x-ads";
import { RtbHouseClient } from "@get-mcp-ads/db/rtbhouse";
import { AdjustClient } from "@get-mcp-ads/db/adjust";
import { AppsFlyerClient } from "@get-mcp-ads/db/appsflyer";
import type { PlatformId } from "@/lib/platforms";

export type AvailableAccount = {
  id: string;
  label: string;
  detail?: string;
  parentId?: string;
  loginCustomerId?: string;
  level?: number;
  directAccess?: boolean;
  manager?: boolean;
  currency?: string;
  childrenUnavailable?: string;
};

async function json(response: Response, contexte: string): Promise<unknown> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${contexte} : ${text.slice(0, 200)}`);
  }
  return JSON.parse(text);
}

export async function listAvailableAccounts(
  platform: PlatformId,
  accessToken: string,
  developerToken?: string,
): Promise<AvailableAccount[]> {
  if (platform === "openai_ads") {
    if (process.env.ADS_OPENAI_ENABLED !== "true") throw new Error("ChatGPT Ads is not enabled on this deployment.");
    const account = await new OpenAIAdsClient(accessToken).account();
    return [{ id: account.id, label: account.account_name || account.name, currency: account.currency_code, detail: [account.id, account.currency_code, account.timezone].join(" · ") }];
  }
  if (platform === "amazon_ads") return new AmazonAdsClient(accessToken, process.env.ADS_AMAZON_CLIENT_ID ?? "").profiles();
  if (platform === "appsflyer") {
    return (await new AppsFlyerClient(accessToken).apps()).map(app => ({ id: app.id, label: app.name, detail: [app.id, app.platform, app.currency, app.timezone].filter(Boolean).join(" · "), ...(app.currency ? { currency: app.currency } : {}) }));
  }
  if (platform === "adjust") return (await new AdjustClient(accessToken).apps()).map(app => ({ id: app.id, label: app.name, detail: app.id }));
  if (platform === "apple_ads") {
    return (await new AppleAdsClient(accessToken).acls()).map(a => ({ id: String(a.adAccount.id), label: a.adAccount.name, detail: `ID ${a.adAccount.id} · ${a.roles.join(", ")}` }));
  }
  if (platform === "x_ads") {
    return (await new XAdsClient(accessToken).accounts()).map(a => ({ id: a.id, label: a.name || a.id, detail: [a.id, a.currency, a.timezone].filter(Boolean).join(" · "), currency: a.currency }));
  }
  if (platform === "rtb_house") {
    const advertisers = await new RtbHouseClient(accessToken).advertisers();
    return advertisers.map(a => ({ id: a.hash, label: a.name, currency: a.currency, detail: [a.currency, a.status].filter(Boolean).join(" · ") }));
  }
  const auth = { authorization: `Bearer ${accessToken}` };

  if (platform === "linkedin_ads") return listLinkedInAccounts(accessToken);
  if (platform === "reddit_ads") return listRedditAccounts(accessToken);
  if (platform === "snapchat_ads") return listSnapchatAccounts(accessToken);
  if (platform === "search_console") {
    const data = (await json(
      await fetch("https://searchconsole.googleapis.com/webmasters/v3/sites", { headers: auth }),
      "Search Console",
    )) as { siteEntry?: { siteUrl: string; permissionLevel: string }[] };
    return (data.siteEntry ?? []).map((s) => ({
      id: s.siteUrl,
      label: s.siteUrl.replace(/^sc-domain:/, ""),
      detail: s.permissionLevel,
    }));
  }

  if (platform === "ga4") {
    const data = (await json(
      await fetch("https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200", {
        headers: auth,
      }),
      "GA4",
    )) as {
      accountSummaries?: {
        account?: string;
        displayName?: string;
        propertySummaries?: { property: string; displayName?: string }[];
      }[];
    };

    return (data.accountSummaries ?? []).flatMap((a) => {
      const parentId = a.account;
      const parent: AvailableAccount[] = parentId
        ? [{
            id: parentId,
            label: a.displayName?.trim() || parentId.replace("accounts/", "Account "),
            detail: parentId.replace("accounts/", ""),
            manager: true,
          }]
        : [];
      return [
        ...parent,
        ...(a.propertySummaries ?? []).map((property) => ({
          id: property.property,
          label: property.displayName?.trim() || property.property,
          detail: property.property.replace("properties/", ""),
          parentId,
        })),
      ];
    });
  }

  if (platform === "google_ads") {
    if (!developerToken) throw new Error("Developer token Google Ads absent.");
    return googleAdsAccounts(accessToken, developerToken);
  }

  if (platform === "meta_ads") {
    const data = (await json(
      await fetch(
        "https://graph.facebook.com/v26.0/me/adaccounts" +
          "?fields=account_id,name,currency,account_status,business{id,name}&limit=200",
        { headers: auth },
      ),
      "Meta",
    )) as {
      data?: {
        account_id: string;
        name?: string;
        currency?: string;
        account_status?: number;
        business?: { id: string; name?: string };
      }[];
    };

    const businesses = new Map<string, string>();
    for (const a of data.data ?? []) {
      if (a.business?.id) businesses.set(a.business.id, a.business.name ?? a.business.id);
    }

    return [
      ...[...businesses].map(([id, name]) => ({
        id: `business:${id}`,
        label: name,
        detail: "Business Manager",
        manager: true,
      })),
      ...(data.data ?? []).map((a) => ({
        id: `act_${a.account_id}`,
        label: a.name?.trim() || `Account ${a.account_id}`,
        detail: `act_${a.account_id}${a.account_status === 1 ? "" : " · inactive"}`,
        parentId: a.business?.id ? `business:${a.business.id}` : undefined,
        currency: a.currency,
      })),
    ];
  }

  if (platform === "tiktok_ads") {
    const appId = process.env.ADS_TIKTOK_CLIENT_ID ?? "";
    const secret = process.env.ADS_TIKTOK_CLIENT_SECRET ?? "";
    const list = (await json(
      await fetch(
        `https://business-api.tiktok.com/open_api/v1.3/oauth2/advertiser/get/?app_id=${encodeURIComponent(appId)}&secret=${encodeURIComponent(secret)}`,
        { headers: { "Access-Token": accessToken } },
      ),
      "TikTok",
    )) as { data?: { list?: { advertiser_id: string; advertiser_name?: string }[] } };

    return (list.data?.list ?? []).map((a) => ({
      id: a.advertiser_id,
      label: a.advertiser_name?.trim() || `Advertiser ${a.advertiser_id}`,
      detail: a.advertiser_id,
    }));
  }

  if (platform === "pinterest_ads") {
    const data = (await json(
      await fetch("https://api.pinterest.com/v5/ad_accounts?page_size=250", { headers: auth }),
      "Pinterest",
    )) as { items?: { id: string; name?: string; currency?: string }[] };

    return (data.items ?? []).map((a) => ({
      id: a.id,
      label: a.name?.trim() || `Ad account ${a.id}`,
      detail: a.id,
      currency: a.currency,
    }));
  }

  return [];
}

function dashed(id: string): string {
  return id.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3");
}

const GOOGLE_ADS_VERSION = "v26";

async function namedFallback(
  id: string,
  headers: Record<string, string>,
  reason: string,
): Promise<AvailableAccount> {
  try {
    const response = (await json(
      await fetch(`https://googleads.googleapis.com/${GOOGLE_ADS_VERSION}/customers/${id}/googleAds:search`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          query: "SELECT customer.descriptive_name, customer.manager, customer.currency_code FROM customer",
        }),
      }),
      "Google Ads customer",
    )) as { results?: { customer?: Record<string, unknown> }[] };

    const customer = response.results?.[0]?.customer ?? {};
    const name = typeof customer.descriptiveName === "string" ? customer.descriptiveName.trim() : "";
    const manager = customer.manager === true;
    return {
      id,
      label: name || dashed(id),
      detail: manager ? `${dashed(id)} · manager` : dashed(id),
      manager,
      currency: typeof customer.currencyCode === "string" ? customer.currencyCode : undefined,
      childrenUnavailable: reason,
      directAccess: true,
    };
  } catch {
    return { id, label: dashed(id), detail: dashed(id), childrenUnavailable: reason, directAccess: true };
  }
}

const MAX_SUB_MANAGER_READS = 200;
const SUB_MANAGER_CONCURRENCY = 4;
const CHILDREN_QUERY = "SELECT customer_client.id, customer_client.level FROM customer_client WHERE customer_client.level = 1";

async function searchAll(
  customer: string,
  query: string,
  headers: Record<string, string>,
): Promise<{ customerClient?: Record<string, unknown> }[]> {
  const rows: { customerClient?: Record<string, unknown> }[] = [];
  const seenPages = new Set<string>();
  let pageToken: string | undefined;
  do {
    const response = (await json(
      await fetch(`https://googleads.googleapis.com/${GOOGLE_ADS_VERSION}/customers/${customer}/googleAds:search`, {
        method: "POST",
        headers,
        body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }),
      }),
      "Google Ads hierarchy",
    )) as { results?: { customerClient?: Record<string, unknown> }[]; nextPageToken?: string };
    rows.push(...(response.results ?? []));
    pageToken = response.nextPageToken;
    if (pageToken && seenPages.has(pageToken)) throw new Error("Google Ads hierarchy returned a repeated page token.");
    if (pageToken) seenPages.add(pageToken);
  } while (pageToken);
  return rows;
}

async function googleAdsAccounts(
  accessToken: string,
  developerToken: string,
): Promise<AvailableAccount[]> {
  const headers = {
    authorization: `Bearer ${accessToken}`,
    "developer-token": developerToken,
    "content-type": "application/json",
  };

  const top = (await json(
    await fetch(`https://googleads.googleapis.com/${GOOGLE_ADS_VERSION}/customers:listAccessibleCustomers`, { headers }),
    "Google Ads",
  )) as { resourceNames?: string[] };

  const roots = (top.resourceNames ?? []).map((r) => r.replace("customers/", ""));
  const found = new Map<string, AvailableAccount>();

  const query = `
    SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager,
           customer_client.level, customer_client.currency_code, customer_client.status,
           customer_client.test_account
    FROM customer_client
  `;

  const placedUnder = new Map<string, string>();
  const toResolve: { root: string; manager: string }[] = [];

  for (const root of roots) {
    let rows: { customerClient?: Record<string, unknown> }[];
    try {
      rows = await searchAll(root, query, headers);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (!found.has(root)) found.set(root, await namedFallback(root, headers, reason));
      continue;
    }

    const rootIsManager = rows.some(({ customerClient: c }) => String(c?.id) === root && c?.manager === true);
    let deepest = 0;
    const subManagers: { id: string; level: number }[] = [];
    for (const row of rows) {
      const client = row.customerClient ?? {};
      const id = String(client.id ?? "");
      if (!id) continue;
      const testAccount = client.testAccount === true;
      if (client.status !== "ENABLED" && !testAccount) continue;
      const name = typeof client.descriptiveName === "string" ? client.descriptiveName.trim() : "";
      const manager = client.manager === true;
      const level = Number(client.level ?? 0);
      if (id !== root) {
        deepest = Math.max(deepest, level);
        if (manager && level >= 1) subManagers.push({ id, level });
        if (level === 1 && !placedUnder.has(id)) placedUnder.set(id, root);
      }

      const entry: AvailableAccount = {
        id,
        label: name || dashed(id),
        detail: (manager ? `${dashed(id)} · manager` : dashed(id)) + (testAccount ? " · Test account" : ""),
        manager,
        currency: typeof client.currencyCode === "string" ? client.currencyCode : undefined,
        parentId: level === 1 && id !== root ? root : undefined,
        loginCustomerId: rootIsManager && level > 0 && id !== root ? root : undefined,
        ...(id === root ? { directAccess: true } : { level }),
      };

      const existing = found.get(id);
      if (!existing || id === root || (!roots.includes(id) && (
        (!existing.loginCustomerId && entry.loginCustomerId) ||
        (/^[\d-]+$/.test(existing.label) && Boolean(name))
      ))) {
        found.set(id, entry);
      }
    }
    if (rootIsManager) {
      for (const sub of subManagers) if (sub.level < deepest) toResolve.push({ root, manager: sub.id });
    }
  }

  for (const [id, parent] of placedUnder) {
    const entry = found.get(id);
    if (entry && !entry.parentId && parent !== id) found.set(id, { ...entry, parentId: parent });
  }

  const asked = new Set<string>();
  const queue = toResolve.filter(({ manager }) => found.get(manager)?.manager === true && !asked.has(manager) && asked.add(manager)).slice(0, MAX_SUB_MANAGER_READS);
  const children: (string[] | null)[] = new Array(queue.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(SUB_MANAGER_CONCURRENCY, queue.length) }, async () => {
    while (next < queue.length) {
      const index = next++;
      const { root, manager } = queue[index];
      try {
        const via = root;
        const rows = await searchAll(manager, CHILDREN_QUERY, { ...headers, "login-customer-id": via });
        children[index] = rows.map((r) => String(r.customerClient?.id ?? "")).filter((id) => id && id !== manager);
      } catch {
        children[index] = null;
      }
    }
  }));
  queue.forEach(({ manager }, index) => {
    for (const id of children[index] ?? []) {
      const entry = found.get(id);
      if (entry && !entry.parentId) found.set(id, { ...entry, parentId: manager });
    }
  });

  return [...found.values()].sort(
    (a, b) => Number(b.manager) - Number(a.manager) || a.label.localeCompare(b.label),
  );
}

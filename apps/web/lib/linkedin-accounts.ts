import type { AvailableAccount } from "./platform-accounts";
export async function listLinkedInAccounts(
  token: string,
): Promise<AvailableAccount[]> {
  const accounts: AvailableAccount[] = [];
  let pageToken: string | undefined;
  const seen = new Set<string>();
  for (let page = 0; page < 100; page++) {
    const params = new URLSearchParams({
      q: "search",
      pageSize: "100",
      ...(pageToken ? { pageToken } : {}),
    });
    const response = await fetch(
      `https://api.linkedin.com/rest/adAccounts?${params}`,
      {
        headers: {
          authorization: `Bearer ${token}`,
          "LinkedIn-Version": "202608",
          "X-Restli-Protocol-Version": "2.0.0",
        },
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!response.ok)
      throw new Error(
        `LinkedIn account discovery failed (HTTP ${response.status}). Reconnect or verify Advertising API access.`,
      );
    const result = await response.json();
    if (!Array.isArray(result.elements))
      throw new Error("Invalid LinkedIn account response");
    for (const row of result.elements) {
      const id = String(row.id);
      if (!/^\d+$/.test(id)) throw new Error("Invalid LinkedIn account ID");
      if (!accounts.some((a) => a.id === id))
        accounts.push({
          id,
          label: row.name || `LinkedIn ${id}`,
          currency: row.currency,
          detail: `${id}${row.test === true ? " · Test account" : ""} · ${row.status}`,
        });
    }
    pageToken = result.metadata?.nextPageToken;
    if (!pageToken) return accounts;
    if (seen.has(pageToken))
      throw new Error(
        "LinkedIn pagination repeated; account discovery incomplete",
      );
    seen.add(pageToken);
  }
  throw new Error(
    "LinkedIn account discovery exceeded 10,000 accounts; narrow authorization.",
  );
}

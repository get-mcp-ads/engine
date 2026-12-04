type Payload = Record<string, unknown>;

export const STORE_WORKSPACE = "Harrington Stores";

export const STORE_ACCOUNTS = {
  connections: [
    { platform: "search_console", accounts: [
      { id: "sc-domain:harringtonstores.co.uk", name: "harringtonstores.co.uk" },
      { id: "https://www.harringtonstores.co.uk/", name: "https://www.harringtonstores.co.uk/" },
      { id: "sc-domain:hs-outlet.co.uk", name: "hs-outlet.co.uk" },
    ] },
    { platform: "google_ads", accounts: [
      { id: "1112223334", name: "Harrington Stores - UK - Search", currency: "GBP" },
      { id: "5556667778", name: "HS Outlet", currency: "GBP" },
    ] },
  ],
};

export const STORE_QUERIES: [string, number, number, number][] = [
  ["harrington stores", 54000, 120000, 1.1],
  ["ugg", 2000, 40000, 4.2],
  ["handbag", 900, 30000, 6.1],
  ["chanel", 500, 25000, 7.3],
  ["harrington store", 7200, 18000, 1.2],
  ["perfume for women", 450, 15000, 5.8],
  ["womens handbags", 300, 12000, 6.4],
  ["harrington stores manchester", 3600, 9000, 1.3],
  ["longchamp tote", 600, 9000, 4.9],
  ["ugg women", 400, 8000, 4.5],
  ["harrington stores opening hours", 2500, 7000, 1.2],
  ["mens puffer jacket", 200, 7000, 8.2],
  ["harrington", 2400, 6000, 1.6],
  ["harrington stores sale", 1500, 5000, 1.4],
  ["harrington stores gift card", 1200, 3000, 1.3],
  ["department stores london", 20, 3000, 15.2],
  ["harringtonstores", 1100, 2500, 1.1],
  ["harrington jacket", 30, 2500, 8.4],
  ["harrington stores ugg", 900, 2000, 1.8],
  ["harington stores", 600, 1500, 1.4],
  ["stores", 30, 1500, 9.1],
  ["harringtonstores.co.uk", 800, 1200, 1],
  ["herrington stores", 420, 1100, 1.5],
  ["harringt\u00f3n stores", 350, 900, 1.2],
  ["stores harrington", 150, 400, 1.6],
  ["harrington  stores ", 40, 100, 1.2],
];

const CAMPAIGNS = [
  { id: "101", name: "UK_Search_Brand_Harrington Stores", channel: "SEARCH", impressions: 52000 },
  { id: "102", name: "UK_Search_Brands_UGG", channel: "SEARCH", impressions: 12000 },
  { id: "103", name: "UK_Search_Brands_Chanel", channel: "SEARCH", impressions: 9000 },
  { id: "104", name: "UK_Search_Generic_Bags", channel: "SEARCH", impressions: 6000 },
  { id: "105", name: "UK_PMax_All", channel: "PERFORMANCE_MAX", impressions: 90000 },
  { id: "106", name: "UK_Search_NonBrand_Fashion", channel: "SEARCH", impressions: 4000 },
];
const KEYWORDS: [string, string, string, number, number][] = [
  ["101", "harrington stores", "EXACT", 30000, 13000],
  ["101", "harrington stores", "PHRASE", 15000, 6000],
  ["101", "harrington store", "EXACT", 4000, 1700],
  ["101", "harington stores", "EXACT", 300, 120],
  ["101", "harrington manchester", "PHRASE", 800, 300],
  ["102", "ugg", "EXACT", 9000, 600],
  ["102", "ugg boots", "PHRASE", 3000, 200],
  ["103", "chanel", "EXACT", 7000, 300],
  ["103", "chanel perfume", "PHRASE", 2000, 90],
];
const TERMS: [string, string, number, number, number][] = [
  ["101", "harrington stores", 30000, 13000, 2600],
  ["101", "harrington stores", 15000, 7000, 1400],
  ["101", "harrington store", 4000, 1700, 300],
  ["101", "harrington stores manchester", 3000, 1200, 240],
  ["101", "harrinton stores", 200, 80, 20],
  ["102", "ugg", 9000, 600, 420],
  ["102", "ugg boots women", 1500, 90, 75],
  ["103", "chanel", 7000, 300, 380],
  ["104", "leather handbag", 6000, 200, 160],
];

export type StoreCall = { tool: string; args: Payload };

export function storeCall(calls: StoreCall[] = []) {
  return async (tool: string, args: Payload): Promise<Payload> => {
    calls.push({ tool, args });
    if (tool === "list_accounts") return STORE_ACCOUNTS;
    if (tool === "gsc_query_search_analytics") {
      const filter = (args.filters as { value: string }[] | undefined)?.[0]?.value;
      const re = filter ? new RegExp(filter.replace(/^\(\?i\)/, ""), "iu") : null;
      const rows = STORE_QUERIES.filter(([q]) => !re || re.test(q)).map(([query, clicks, impressions, position]) => ({ query, clicks, impressions, ctr: Math.round((clicks / impressions) * 10000) / 100, position }));
      return { data: rows, rowCount: rows.length };
    }
    if (tool === "google_ads_run_gaql") {
      const query = String(args.query);
      if (/FROM campaign /.test(query)) return { data: CAMPAIGNS.map((c) => ({ campaign: { id: c.id, name: c.name, advertisingChannelType: c.channel }, metrics: { impressions: String(c.impressions) } })) };
      if (/FROM search_term_view/.test(query)) return { data: TERMS.map(([id, term, impressions, clicks, cost]) => ({ campaign: { id }, searchTermView: { searchTerm: term }, metrics: { impressions: String(impressions), clicks: String(clicks), costMicros: String(cost * 1_000_000) } })) };
      if (/FROM keyword_view/.test(query)) {
        const ids = new Set((query.match(/campaign\.id IN \(([^)]*)\)/)?.[1] ?? "").split(",").map((s) => s.trim()));
        return { data: KEYWORDS.filter(([id]) => ids.has(id)).map(([id, text, matchType, impressions, clicks]) => ({ campaign: { id }, adGroupCriterion: { keyword: { text, matchType } }, metrics: { impressions: String(impressions), clicks: String(clicks) } })) };
      }
    }
    throw new Error(`unexpected ${tool}`);
  };
}

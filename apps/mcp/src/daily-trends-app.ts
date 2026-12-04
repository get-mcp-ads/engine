import { DAILY_TRENDS_APP_HTML } from "./daily-trends-app-markup";
import { CREATIVE_IMAGE_HOSTS } from "./creatives";
import { UI_MIME_TYPE } from "./client";
import { fingerprint } from "./fingerprint";
import { openaiResourceMeta } from "./openai-ui";

const BASE = "ui://getmcpads/daily-trends";
let uri: string | null = null;

export const dailyTrendsAppUri = () => (uri ??= `${BASE}/${fingerprint(DAILY_TRENDS_APP_HTML + JSON.stringify(CREATIVE_IMAGE_HOSTS))}`);
export const isDailyTrendsAppUri = (value: string) => value === BASE || value.startsWith(`${BASE}/`);

export const DAILY_TRENDS_APP_RESOURCE = {
  get uri() {
    return dailyTrendsAppUri();
  },
  name: "daily-trends",
  mimeType: UI_MIME_TYPE,
  description: "Daily trends of one creative or a few ads: period totals, the change against the previous period, and a day-by-day chart.",
};

export const dailyTrendsAppContents = (requestedUri = dailyTrendsAppUri()) => ({
  contents: [
    {
      uri: requestedUri,
      mimeType: UI_MIME_TYPE,
      text: DAILY_TRENDS_APP_HTML,
      _meta: {
        ui: { csp: { resourceDomains: CREATIVE_IMAGE_HOSTS, connectDomains: [] }, prefersBorder: true },
        ...openaiResourceMeta("Daily trends are displayed: period totals, the change against the previous period and a day-by-day chart. The person can switch KPIs, change the period and ask about what they see.", ["inline", "fullscreen"]),
      },
    },
  ],
});

export const dailyTrendsUiMeta = () => ({ ui: { resourceUri: dailyTrendsAppUri(), visibility: ["model", "app"] as const } });

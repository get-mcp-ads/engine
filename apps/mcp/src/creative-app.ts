import { CREATIVE_APP_HTML } from "./creative-app-markup";
import { CREATIVE_FRAME_HOSTS, CREATIVE_IMAGE_HOSTS } from "./creatives";
import { UI_MIME_TYPE } from "./client";
import { fingerprint } from "./fingerprint";
import { openaiResourceMeta } from "./openai-ui";

const CREATIVE_APP_BASE = "ui://getmcpads/creatives";

let uri: string | null = null;

export function creativeAppUri(): string {
  if (uri === null) uri = `${CREATIVE_APP_BASE}/${fingerprint(CREATIVE_APP_HTML + JSON.stringify([CREATIVE_IMAGE_HOSTS, CREATIVE_FRAME_HOSTS]))}`;
  return uri;
}

export function isCreativeAppUri(value: string): boolean {
  return value === CREATIVE_APP_BASE || value.startsWith(`${CREATIVE_APP_BASE}/`);
}

export const CREATIVE_APP_RESOURCE = {
  get uri() {
    return creativeAppUri();
  },
  name: "creatives-gallery",
  mimeType: UI_MIME_TYPE,
  description:
    "Interactive gallery for ad creatives. Rendered inline by hosts that support the MCP Apps extension.",
};

export function creativeAppContents(requestedUri = creativeAppUri()) {
  return {
    contents: [
      {
        uri: requestedUri,
        mimeType: UI_MIME_TYPE,
        text: CREATIVE_APP_HTML,
        _meta: {
          ui: {
            csp: {
              resourceDomains: CREATIVE_IMAGE_HOSTS,
              frameDomains: CREATIVE_FRAME_HOSTS,
            },
            prefersBorder: true,
          },
          ...openaiResourceMeta("A creative gallery or KPI cards are displayed. The person can open a creative, compare up to three, change dates and KPIs, and share a selection as context.", ["inline", "fullscreen"]),
        },
      },
    ],
  };
}

export function creativeUiMeta() {
  return { ui: { resourceUri: creativeAppUri(), visibility: ["model", "app"] as const } };
}

import { deploymentOrigins } from "./urls";
import type { Env } from "./types";
import { COCKPIT_APP_HTML } from "./cockpit-app-markup";
import { UI_MIME_TYPE } from "./client";
import { CREATIVE_FRAME_HOSTS, CREATIVE_IMAGE_HOSTS } from "./creatives";
import { fingerprint } from "./fingerprint";
import { openaiResourceMeta } from "./openai-ui";

const BASE = "ui://getmcpads/cockpit";
let uri: string | null = null;

export const cockpitAppUri = () => (uri ??= `${BASE}/${fingerprint(COCKPIT_APP_HTML + JSON.stringify([COCKPIT_RESOURCE_DOMAINS, CREATIVE_FRAME_HOSTS]))}`);
export const isCockpitAppUri = (value: string) => value === BASE || value.startsWith(`${BASE}/`);

export const COCKPIT_APP_RESOURCE = {
  get uri() { return cockpitAppUri(); },
  name: "ads-cockpit",
  mimeType: UI_MIME_TYPE,
  description: "Ads cockpit: every client workspace, ad account, alert, automation, launch and export in one place, with per-account performance loaded on demand.",
};

export const COCKPIT_RESOURCE_DOMAINS = [...CREATIVE_IMAGE_HOSTS];

export function cockpitAppContents(requested = cockpitAppUri(), env: Pick<Env, "APP_BASE_URL" | "MCP_PUBLIC_URL" | "MCP_ISSUER"> = {}) {
  return {
    contents: [{
      uri: requested,
      mimeType: UI_MIME_TYPE,
      text: COCKPIT_APP_HTML,
      _meta: {
        ui: { prefersBorder: true, csp: { resourceDomains: [...deploymentOrigins(env), ...COCKPIT_RESOURCE_DOMAINS], connectDomains: [], frameDomains: CREATIVE_FRAME_HOSTS } },
        ...openaiResourceMeta("The Get MCP Ads cockpit is open: client workspaces, ad accounts, alerts, automations, launches and exports. The person can select accounts, campaigns or creatives in it; their selection is shared as context.", ["inline", "fullscreen"], "fullscreen"),
      },
    }],
  };
}

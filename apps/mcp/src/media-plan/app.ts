import { MEDIA_PLAN_APP_HTML } from "./app-markup";
import { UI_MIME_TYPE } from "../client";
import { fingerprint } from "../fingerprint";
import { openaiResourceMeta } from "../openai-ui";

const BASE = "ui://getmcpads/media-plan";
let uri: string | null = null;

export const mediaPlanAppUri = () => (uri ??= `${BASE}/${fingerprint(MEDIA_PLAN_APP_HTML)}`);
export const isMediaPlanAppUri = (value: string) => value === BASE || value.startsWith(`${BASE}/`);

export const MEDIA_PLAN_APP_RESOURCE = {
  get uri() {
    return mediaPlanAppUri();
  },
  name: "media-plan",
  mimeType: UI_MIME_TYPE,
  description: "A media plan read from the client's file: totals per platform, lines, naming and questions, the copy of its creative files, then one approval and the creation's progress. It stays current on its own: open it once per conversation.",
};

export const mediaPlanAppContents = (requestedUri = mediaPlanAppUri()) => ({
  contents: [
    {
      uri: requestedUri,
      mimeType: UI_MIME_TYPE,
      text: MEDIA_PLAN_APP_HTML,
      _meta: {
        ui: { csp: { resourceDomains: [], connectDomains: [] }, prefersBorder: true },
        ...openaiResourceMeta("The media plan is displayed: totals per platform, lines, naming, open questions, the paused proposals to approve and the creation's progress. The card runs its own actions; do not ask for a second confirmation.", ["inline", "fullscreen"]),
      },
    },
  ],
});

export const mediaPlanUiMeta = () => ({ ui: { resourceUri: mediaPlanAppUri(), visibility: ["model", "app"] as const } });

import { openaiResourceMeta } from "./openai-ui";
import { SHEET_APP_HTML } from "./sheet-app-markup";
import { fingerprint } from "./fingerprint";
import { UI_MIME_TYPE } from "./client";
const base = "ui://getmcpads/sheet-export";
export const sheetAppUri = () => base + "/" + fingerprint(SHEET_APP_HTML);
export const isSheetAppUri = (uri: string) =>
  uri === base || uri.startsWith(base + "/");
export const sheetUiMeta = () => ({
  ui: { resourceUri: sheetAppUri(), visibility: ["model", "app"] },
});
export const SHEET_APP_RESOURCE = {
  get uri() {
    return sheetAppUri();
  },
  name: "sheet-export",
  mimeType: UI_MIME_TYPE,
  description:
    "Configure a Google Sheets export in the conversation. The same tools work in text clients.",
};
export const sheetAppContents = (uri = sheetAppUri()) => ({
  contents: [
    {
      uri,
      mimeType: UI_MIME_TYPE,
      text: SHEET_APP_HTML,
      _meta: {
        ui: {
          prefersBorder: true,
          csp: { resourceDomains: [], connectDomains: [] },
        },
        ...openaiResourceMeta("A Google Sheets export draft is displayed: destination and refresh choices, then its run status.", ["inline"]),
      },
    },
  ],
});

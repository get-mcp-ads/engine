import { PRODUCT_SET_APP_HTML } from "./product-set-app-markup";
import { CREATIVE_IMAGE_HOSTS } from "./creatives";
import { UI_MIME_TYPE } from "./client";
import { fingerprint } from "./fingerprint";
import { openaiResourceMeta } from "./openai-ui";
import { thumbnailOrigin } from "./creative-thumbnails";
import { PRODUCT_THUMBNAIL_PATH } from "./product-thumbnails";
import type { Env } from "./types";

const BASE = "ui://getmcpads/product-set";
let uri: string | null = null;

export const productSetAppUri = () => (uri ??= `${BASE}/${fingerprint(PRODUCT_SET_APP_HTML + JSON.stringify(CREATIVE_IMAGE_HOSTS) + PRODUCT_THUMBNAIL_PATH)}`);
export const isProductSetAppUri = (value: string) => value === BASE || value.startsWith(`${BASE}/`);

export const PRODUCT_SET_APP_RESOURCE = {
  get uri() {
    return productSetAppUri();
  },
  name: "product-set",
  mimeType: UI_MIME_TYPE,
  description: "Products of a Meta catalog product set: thumbnails, prices, availability and eligibility for ads, page by page.",
};

export const productSetResourceDomains = (env: Env = {}): string[] => [...new Set([...CREATIVE_IMAGE_HOSTS, thumbnailOrigin(env)])];

export const productSetAppContents = (requestedUri = productSetAppUri(), env: Env = {}) => ({
  contents: [
    {
      uri: requestedUri,
      mimeType: UI_MIME_TYPE,
      text: PRODUCT_SET_APP_HTML,
      _meta: {
        ui: { csp: { resourceDomains: productSetResourceDomains(env), connectDomains: [] }, prefersBorder: true },
        ...openaiResourceMeta("The products of a Meta product set are displayed with their eligibility, prices and availability. The card pages through them on its own.", ["inline"]),
      },
    },
  ],
});

export const productSetUiMeta = () => ({ ui: { resourceUri: productSetAppUri(), visibility: ["model", "app"] as const } });

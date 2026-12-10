import { appUrl, deploymentOrigins } from "../urls";
import { fingerprint } from "../fingerprint";
import { openaiResourceMeta } from "../openai-ui";
import { UI_MIME_TYPE } from "../client";
import type { Env } from "../types";
import { LAUNCHER_HTML } from "./app-markup";
import { CREATIVE_IMAGE_HOSTS } from '../creatives';
import { AD_PREVIEW_FRAME_HOSTS } from "../sources/meta_ads/platforms/meta/ad-preview";
import { TIKTOK_PREVIEW_FRAME_HOSTS } from "../sources/tiktok_ads/platforms/tiktok/ad-preview";
import { PINTEREST_PREVIEW_FRAME_HOSTS } from "../sources/pinterest_ads/platforms/pinterest/ad-preview";
import { OPENAI_PREVIEW_FRAME_HOSTS } from "../sources/openai_ads/ad-preview";
export const LAUNCHER_FRAME_HOSTS = [...AD_PREVIEW_FRAME_HOSTS, ...TIKTOK_PREVIEW_FRAME_HOSTS, ...PINTEREST_PREVIEW_FRAME_HOSTS, ...OPENAI_PREVIEW_FRAME_HOSTS];
const LOGO_BASE = "__LOGO_BASE__";
const base = "ui://getmcpads/campaign-launcher";
export const launcherAppUri = () => `${base}/${fingerprint(LAUNCHER_HTML + JSON.stringify(CREATIVE_IMAGE_HOSTS) + JSON.stringify(LAUNCHER_FRAME_HOSTS))}`;
export const isLauncherAppUri = (uri: string) => uri === base || uri.startsWith(base + "/");
export const launcherUiMeta = () => ({ ui: { resourceUri: launcherAppUri(), visibility: ["model", "app"] } });
export const LAUNCHER_APP_RESOURCE = { get uri() { return launcherAppUri(); }, name: "campaign-launcher", mimeType: UI_MIME_TYPE, description: "Review supplied media, campaigns, groups and ads. Approve creation in pause, with optional explicit activation, then inspect per-platform progress." };
export function launcherAppContents(uri = launcherAppUri(), env: Env = {}) {
  const logos = appUrl(env, "/home/assets/") ?? "";
  return { contents: [{ uri, mimeType: UI_MIME_TYPE, text: LAUNCHER_HTML.split(LOGO_BASE).join(logos), _meta: { ui: { prefersBorder: true, csp: { resourceDomains: [...new Set([...deploymentOrigins(env),...CREATIVE_IMAGE_HOSTS])], connectDomains: [], frameDomains: LAUNCHER_FRAME_HOSTS } }, ...openaiResourceMeta("A campaign launch proposal is displayed with its campaigns, groups and ads per platform, and approval controls. Items the person ticks arrive as attachments plus one background block with their exact targetId, stepIds and path. A selection points at items; it is never an approval. Nothing is published until the person approves this revision.", ["inline", "fullscreen"]) } }] };
}

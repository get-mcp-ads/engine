import { decryptToken, encryptToken } from "@get-mcp-ads/db/crypto";
import type { ChatChannel } from "./alert-kinds";

export const CHAT_CHANNEL_NAMES: Record<ChatChannel, string> = { slack: "Slack", teams: "Microsoft Teams" };
export const CHAT_POST_TIMEOUT_MS = 5000;
export const CHAT_MAX_ATTEMPTS = 3;

export class ChannelError extends Error {}

const SLACK_PATH = /^\/(services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+|workflows\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+|triggers\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+)\/?$/;
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const LOGIC_HOST = new RegExp(`^(?:${LABEL}\\.)+logic\\.azure\\.com$`);
const POWER_HOST = new RegExp(`^(?:${LABEL}\\.)+environment\\.api\\.powerplatform\\.com$`);

export function channelOf(raw: string): ChatChannel {
  if (raw.length > 2048 || /\s/.test(raw)) throw new ChannelError("The webhook URL is not valid.");
  let url: URL;
  try { url = new URL(raw); } catch { throw new ChannelError("The webhook URL is not valid."); }
  if (url.protocol !== "https:") throw new ChannelError("The webhook URL must use https.");
  if (url.username || url.password) throw new ChannelError("The webhook URL cannot carry credentials.");
  if (url.port) throw new ChannelError("The webhook URL cannot name a port.");
  if (url.hash) throw new ChannelError("The webhook URL cannot carry a fragment.");
  const host = url.hostname.toLowerCase();
  if (host === "hooks.slack.com") {
    if (url.search || !SLACK_PATH.test(url.pathname)) throw new ChannelError("A Slack webhook URL looks like https://hooks.slack.com/services/T.../B.../... or https://hooks.slack.com/workflows/....");
    return "slack";
  }
  if (LOGIC_HOST.test(host)) {
    if (!/^\/workflows\/[A-Za-z0-9]+\/triggers\/[A-Za-z0-9_-]+\/paths\/invoke\/?$/.test(url.pathname)) throw new ChannelError("A Teams Workflows webhook URL looks like https://<region>.logic.azure.com/workflows/<id>/triggers/manual/paths/invoke?....");
    return "teams";
  }
  if (POWER_HOST.test(host)) {
    if (!/^\/powerautomate\/automations\/direct\/workflows\/[A-Za-z0-9]+\/triggers\/[A-Za-z0-9_-]+\/paths\/invoke\/?$/.test(url.pathname)) throw new ChannelError("A Teams Workflows webhook URL on powerplatform.com looks like https://<env>.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/<id>/triggers/manual/paths/invoke?....");
    return "teams";
  }
  throw new ChannelError("Only Slack incoming webhooks (hooks.slack.com) and Microsoft Teams Workflows webhooks (logic.azure.com, environment.api.powerplatform.com) are accepted.");
}

export function requireChannelUrl(channel: ChatChannel, raw: string): string {
  const found = channelOf(raw.trim());
  if (found !== channel) throw new ChannelError(`This is a ${CHAT_CHANNEL_NAMES[found]} webhook URL, not a ${CHAT_CHANNEL_NAMES[channel]} one.`);
  return raw.trim();
}

export function maskWebhook(raw: string): string {
  const url = new URL(raw);
  const first = url.pathname.split("/").filter(Boolean)[0] ?? "";
  const tail = raw.replace(/\/+$/, "").slice(-4);
  return `https://${url.hostname}/${first}/...${tail}`;
}

export const sealWebhook = (url: string, key: string) => encryptToken(url, key);
export const openWebhook = (sealed: string, key: string) => decryptToken(sealed, key);

export type ChatMessage = { title: string; context?: string; facts?: { label: string; value: string }[]; lines: string[]; url?: string; label: string };

const slackEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const run = (text: string, extra: Record<string, unknown> = {}) => ({ type: "TextRun", text, ...extra });
const rich = (inlines: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({ type: "RichTextBlock", inlines, ...extra });

export function chatPayload(channel: ChatChannel, message: ChatMessage): Record<string, unknown> {
  const title = message.title.slice(0, 200);
  const context = message.context?.slice(0, 300);
  const facts = (message.facts ?? []).slice(0, 4).map((f) => ({ label: f.label.slice(0, 80), value: f.value.slice(0, 200) }));
  const lines = message.lines.slice(0, 8).map((l) => l.slice(0, 300));
  const body = [...(context ? [context] : []), ...facts.map((f) => `${f.label}: ${f.value}`), ...lines];
  if (channel === "slack")
    return {
      text: slackEscape([title, ...body, ...(message.url ? [`${message.label}: ${message.url}`] : [])].join("\n")),
      mrkdwn: false,
      blocks: [{
        type: "rich_text",
        elements: [{
          type: "rich_text_section",
          elements: [
            { type: "text", text: title, style: { bold: true } },
            { type: "text", text: `\n${body.map((l) => `${l}\n`).join("")}` },
            ...(message.url ? [{ type: "link", url: message.url, text: message.label }] : []),
          ],
        }],
      }],
      unfurl_links: false,
      unfurl_media: false,
    };
  return {
    type: "message",
    attachments: [{
      contentType: "application/vnd.microsoft.card.adaptive",
      contentUrl: null,
      content: {
        $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
        type: "AdaptiveCard",
        version: "1.4",
        body: [
          rich([run(title, { weight: "Bolder", size: "Medium" })]),
          ...(context ? [rich([run(context, { isSubtle: true, size: "Small" })], { spacing: "None" })] : []),
          ...facts.map((f, i) => ({
            type: "ColumnSet",
            spacing: i === 0 ? "Medium" : "Small",
            columns: [
              { type: "Column", width: "150px", items: [rich([run(f.label, { weight: "Bolder" })])] },
              { type: "Column", width: "stretch", items: [rich([run(f.value)])] },
            ],
          })),
          ...lines.map((text, i) => rich([run(text)], { spacing: i === 0 ? "Medium" : "Small" })),
        ],
        ...(message.url ? { actions: [{ type: "Action.OpenUrl", title: message.label, url: message.url }] } : {}),
      },
    }],
  };
}

export type PostOutcome = { ok: boolean; status: number | null; error: string | null };

export async function postChat(channel: ChatChannel, url: string, message: ChatMessage, send: typeof fetch = fetch): Promise<PostOutcome> {
  try {
    requireChannelUrl(channel, url);
  } catch (error) {
    return { ok: false, status: null, error: error instanceof Error ? error.message : "Invalid webhook URL." };
  }
  try {
    const response = await send(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(chatPayload(channel, message)),
      redirect: "manual",
      signal: AbortSignal.timeout(CHAT_POST_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) return { ok: false, status: response.status, error: "The webhook answered with a redirect, which is never followed." };
    if (!response.ok) {
      const body = (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160);
      return { ok: false, status: response.status, error: `${CHAT_CHANNEL_NAMES[channel]} refused the message (HTTP ${response.status}${body ? `: ${body}` : ""}).` };
    }
    return { ok: true, status: response.status, error: null };
  } catch (error) {
    const timeout = error instanceof Error && /timeout|abort/i.test(`${error.name} ${error.message}`);
    return { ok: false, status: null, error: timeout ? `${CHAT_CHANNEL_NAMES[channel]} did not answer within ${CHAT_POST_TIMEOUT_MS / 1000} seconds.` : `${CHAT_CHANNEL_NAMES[channel]} could not be reached.` };
  }
}

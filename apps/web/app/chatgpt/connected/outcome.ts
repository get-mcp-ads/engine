import type { PlatformMarkId } from "@/components/brand/platform-mark";
import { SOURCES } from "@/lib/site";

export type Outcome = {
  tone: "done" | "declined" | "failed" | "neutral";
  platform: { id: PlatformMarkId; name: string } | null;
  verdict: string | null;
  title: string;
  body: string;
  next: string;
  reference: string | null;
  host: Host;
};

type Host = {
  tab: string;
  place: string;
  promise: string;
  sources: string | null;
};

type Params = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

const SHORT: Partial<Record<PlatformMarkId, string>> = { meta_ads: "Meta", tiktok_ads: "TikTok", pinterest_ads: "Pinterest", snapchat_ads: "Snapchat", linkedin_ads: "LinkedIn", reddit_ads: "Reddit", ga4: "Google Analytics" };

function platformOf(id: string): Outcome["platform"] {
  const source = SOURCES.find((s) => s.id === id);
  return source ? { id: source.id, name: SHORT[source.id] ?? source.name } : null;
}

function read(params: Params) {
  const platform = platformOf(one(params.platform));
  const raw = one(params.reason);
  const count = Number.parseInt(one(params.accounts), 10);
  return {
    status: one(params.connection),
    platform,
    name: platform?.name ?? "The platform",
    raw,
    reference: /^[a-z0-9_-]{1,64}$/i.test(raw) ? raw : null,
    count,
    known: Number.isFinite(count) && count >= 0,
    ticked: one(params.ticked) === "1",
  };
}

export function connectionOutcome(params: Params): Outcome {
  return chatgptOutcome(params);
}

function reasonSentence(reason: string, name: string): string {
  switch (reason) {
    case "link_expired":
      return "This link expired before it was used. Start again from ChatGPT: it opens a fresh one.";
    case "other_account":
      return "You are signed in here with a different Get MCP Ads account than the one connected in ChatGPT. Sign in with that account, then start again from ChatGPT.";
    case "access_removed":
      return "You are no longer a member of this organisation in Get MCP Ads, so nothing could be connected for it.";
    case "unknown_platform":
    case "source_unavailable":
      return "This platform cannot be connected from ChatGPT right now.";
    case "forbidden":
      return "Only owners and admins of this organisation can connect platforms. Ask one of them to connect it.";
    case "state_missing":
    case "state_expired":
    case "state_mismatch":
    case "workspace_changed":
      return `The sign-in took too long or was started in another tab. Nothing was stored. Start again from ChatGPT.`;
    case "missing_code":
    case "token_exchange_failed":
    case "token_response_invalid":
    case "token_missing":
    case "apple_exchange_failed":
    case "reddit_token_invalid":
    case "credentials_missing":
      return `${name} did not complete the sign-in. Nothing was stored. Try again from ChatGPT.`;
    default:
      return "Something went wrong on our side. Nothing was stored. Try again from ChatGPT.";
  }
}

function chatgptOutcome(params: Params): Outcome {
  const { status, platform, name, raw, reference, count, known, ticked } = read(params);
  const applications = platform?.id === "adjust" || platform?.id === "appsflyer";
  const item = applications ? "application" : "ad account";
  const host: Host = {
    tab: "Back to ChatGPT",
    place: "ChatGPT",
    promise: applications ? "Get MCP Ads only reads the applications you select, and you can change them from ChatGPT at any time." : "Get MCP Ads only reaches the ad accounts you tick, and you can change them from ChatGPT at any time.",
    sources: platform ? `/dashboard/sources?source=${platform.id}` : "/dashboard/sources",
  };

  if (status === "ok") {
    if (known && count === 0) {
      return {
        tone: "declined",
        platform,
        verdict: applications ? "No application" : "No ad account",
        title: `${name} is connected, with no ${item}`,
        body: `This login does not reach any ${item} on ${name}, so there is nothing to choose yet.`,
        next: `Return to ChatGPT and reconnect with a login that has access to an ${item}.`,
        reference: null,
        host,
      };
    }
    return {
      tone: "done",
      platform,
      verdict: "Connected",
      title: `${name} is connected`,
      body: ticked
        ? `Get MCP Ads found your ${item} and selected it, so it is ready to use.`
        : known
          ? `Get MCP Ads found ${count} ${item}${count === 1 ? "" : "s"}. None is shared until you tick it.`
          : applications ? "None of its applications is shared until you select it." : "None of its ad accounts is shared until you tick it.",
      next: ticked
        ? "Return to ChatGPT. The cockpit shows the account on its own."
        : applications ? "Return to ChatGPT and choose the applications Get MCP Ads may read. iOS and Android use the same connection." : "Return to ChatGPT and tick the accounts Get MCP Ads may reach. The cockpit already has the list.",
      reference: null,
      host,
    };
  }
  if (status === "declined") {
    return {
      tone: "declined",
      platform,
      verdict: "Declined",
      title: `${name} was not connected`,
      body: `Access was declined on ${platform ? `${name}'s` : "the"} consent screen, so nothing was stored.`,
      next: "Return to ChatGPT. You can start again from the cockpit whenever you are ready.",
      reference: null,
      host,
    };
  }
  if (status === "failed") {
    return {
      tone: "failed",
      platform,
      verdict: "Not connected",
      title: platform ? `${name} could not be connected` : "The connection did not complete",
      body: reasonSentence(raw, name),
      next: "Return to ChatGPT and start the connection again from the cockpit.",
      reference,
      host,
    };
  }
  return {
    tone: "neutral",
    platform,
    verdict: null,
    title: "Return to ChatGPT",
    body: "This page confirms connections started from ChatGPT. There is nothing to do here.",
    next: "Switch back to ChatGPT to carry on.",
    reference: null,
    host,
  };
}

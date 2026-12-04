import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ChatGPTConnectedPage from "./page";
import { connectionOutcome } from "./outcome";

it("keeps an Adjust application unselected until the person chooses it", () => {
  const result = connectionOutcome({ connection: "ok", platform: "adjust", accounts: "1" });
  expect(result.platform?.id).toBe("adjust");
  expect(result.body).toBe("Get MCP Ads found 1 application. None is shared until you tick it.");
  expect(result.next).toContain("choose the applications");
});

const render = async (params: Record<string, string>) =>
  renderToStaticMarkup(createElement("div", null, await ChatGPTConnectedPage({ searchParams: Promise.resolve(params) })));
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the ChatGPT return page", () => {
  it("says a platform is connected, how many accounts it found, and sends the person back", () => {
    const many = connectionOutcome({ connection: "ok", platform: "meta_ads", accounts: "3" });
    expect(many).toMatchObject({ tone: "done", verdict: "Connected", title: "Meta is connected", platform: { id: "meta_ads", name: "Meta" }, reference: null });
    expect(many.body).toBe("Get MCP Ads found 3 ad accounts. None is shared until you tick it.");
    expect(many.next).toContain("Return to ChatGPT and tick the accounts");

    const ticked = connectionOutcome({ connection: "ok", platform: "google_ads", accounts: "1", ticked: "1" });
    expect(ticked.title).toBe("Google Ads is connected");
    expect(ticked.body).toBe("Get MCP Ads found your ad account and selected it, so it is ready to use.");
    expect(ticked.next).toBe("Return to ChatGPT. The cockpit shows the account on its own.");

    const none = connectionOutcome({ connection: "ok", platform: "tiktok_ads", accounts: "0" });
    expect(none).toMatchObject({ tone: "declined", verdict: "No ad account", title: "TikTok is connected, with no ad account" });
  });

  it("explains a refusal and every known failure in a plain sentence, with the code only as a reference", () => {
    expect(connectionOutcome({ connection: "declined", platform: "pinterest_ads" })).toMatchObject({ tone: "declined", verdict: "Declined", title: "Pinterest was not connected", body: "Access was declined on Pinterest's consent screen, so nothing was stored." });
    const reasons: Record<string, string> = {
      link_expired: "This link expired before it was used. Start again from ChatGPT: it opens a fresh one.",
      other_account: "You are signed in here with a different Get MCP Ads account than the one connected in ChatGPT. Sign in with that account, then start again from ChatGPT.",
      access_removed: "You are no longer a member of this organisation in Get MCP Ads, so nothing could be connected for it.",
      unknown_platform: "This platform cannot be connected from ChatGPT right now.",
      forbidden: "Only owners and admins of this organisation can connect platforms. Ask one of them to connect it.",
      state_expired: "The sign-in took too long or was started in another tab. Nothing was stored. Start again from ChatGPT.",
      token_exchange_failed: "Meta did not complete the sign-in. Nothing was stored. Try again from ChatGPT.",
      something_new: "Something went wrong on our side. Nothing was stored. Try again from ChatGPT.",
    };
    for (const [reason, sentence] of Object.entries(reasons)) {
      const outcome = connectionOutcome({ connection: "failed", platform: "meta_ads", reason });
      expect(outcome.body, reason).toBe(sentence);
      expect(outcome.reference, reason).toBe(reason);
      expect(outcome.tone).toBe("failed");
    }
    expect(connectionOutcome({ connection: "failed", reason: "link_expired" }).title).toBe("The connection did not complete");
    expect(connectionOutcome({ connection: "failed", reason: "<script>alert(1)</script>" }).reference).toBeNull();
    expect(connectionOutcome({}).title).toBe("Return to ChatGPT");
    expect(connectionOutcome({ connection: "ok", platform: "not_a_platform" }).platform).toBeNull();
  });

  it("renders one action, a fallback to Sources, and no plan or offer, without a session", async () => {
    const html = await render({ connection: "ok", platform: "meta_ads", accounts: "3" });
    const text = words(html);
    expect(text).toContain("Meta is connected");
    expect(text).toContain("Continue in ChatGPT");
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(text).toContain("Close this tab");
    expect(html).toContain('href="/dashboard/sources?source=meta_ads"');
    expect(text).not.toMatch(/upgrade|pricing|trial|plan\b|€|\$\d/i);
    expect(text).not.toMatch(/[\u2013\u2014]/);

    const failed = words(await render({ connection: "failed", platform: "meta_ads", reason: "other_account" }));
    expect(failed).toContain("Meta could not be connected");
    expect(failed).toContain("Reference for support: other_account");
  });

  it("keeps every ChatGPT sentence, the tab title and the Sources fallback exactly as they were", async () => {
    const chatgpt = { tab: "Back to ChatGPT", place: "ChatGPT", promise: "Get MCP Ads only reaches the ad accounts you tick, and you can change them from ChatGPT at any time." };
    const cases: [Record<string, string>, Partial<Record<"title" | "body" | "next", string>>][] = [
      [{ connection: "ok", platform: "meta_ads", accounts: "3" }, { body: "Get MCP Ads found 3 ad accounts. None is shared until you tick it.", next: "Return to ChatGPT and tick the accounts Get MCP Ads may reach. The cockpit already has the list." }],
      [{ connection: "ok", platform: "meta_ads" }, { body: "None of its ad accounts is shared until you tick it." }],
      [{ connection: "ok", platform: "meta_ads", accounts: "0" }, { next: "Return to ChatGPT and reconnect with a login that has access to an ad account." }],
      [{ connection: "declined", platform: "meta_ads" }, { next: "Return to ChatGPT. You can start again from the cockpit whenever you are ready." }],
      [{ connection: "failed", platform: "meta_ads", reason: "link_expired" }, { next: "Return to ChatGPT and start the connection again from the cockpit." }],
      [{}, { body: "This page confirms connections started from ChatGPT. There is nothing to do here.", next: "Switch back to ChatGPT to carry on." }],
    ];
    for (const [params, expected] of cases) {
      const outcome = connectionOutcome(params);
      expect(outcome, JSON.stringify(params)).toMatchObject(expected);
      expect(outcome.host).toMatchObject(chatgpt);
      expect(connectionOutcome({ ...params, via: "chatgpt" })).toEqual(outcome);
    }
    expect(connectionOutcome({ connection: "ok", platform: "meta_ads" }).host.sources).toBe("/dashboard/sources?source=meta_ads");
    expect(connectionOutcome({ connection: "failed", reason: "link_expired" }).host.sources).toBe("/dashboard/sources");

    const text = words(await render({ connection: "ok", platform: "meta_ads", accounts: "3" }));
    expect(text).toContain("If this tab stays open, close it yourself. Prefer to finish here? Open Sources .");
    expect(text).toContain(chatgpt.promise);
  });
});

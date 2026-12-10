import { describe, expect, it } from "vitest";
import { launcherAppContents } from "../src/launcher/app";

describe("the Launcher card and Meta's ad previews", () => {
  it("lets the card frame Meta, TikTok, Pinterest and ChatGPT Ads preview pages, and nothing else", () => {
    const csp = (launcherAppContents().contents[0]._meta.ui as { csp: { frameDomains?: string[]; connectDomains: string[] } }).csp;
    expect(csp.frameDomains).toEqual(["https://www.facebook.com", "https://business.facebook.com", "https://ads.tiktok.com", "https://ads.pinterest.com", "https://ads.openai.com"]);
    expect(csp.connectDomains).toEqual([]);
  });
});

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DONE_LINES, donePage, doneOutcome } from "./done-page";

const sha = (text: string) => createHash("sha256").update(text).digest("base64");

describe("the blank page a connection ends on when an app opened the tab", () => {
  it("closes itself after a connection, with the fallback line", async () => {
    const response = donePage("ok");
    const html = await response.text();
    expect(html).toContain(DONE_LINES.connected);
    expect(DONE_LINES.connected).toBe("Connected. You can close this tab.");
    const script = /<script>(.*?)<\/script>/.exec(html)?.[1];
    expect(script).toBe("try{window.close()}catch(e){}");
    const policy = response.headers.get("content-security-policy")!;
    expect(policy).toContain(`script-src 'sha256-${sha(script!)}'`);
    expect(policy).toContain(`style-src 'sha256-${sha(/<style>(.*?)<\/style>/.exec(html)![1])}'`);
    expect(policy).toContain("default-src 'none'");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("stays open and says so when nothing was connected (the app hears nothing then)", async () => {
    for (const [connection, line] of [["declined", DONE_LINES.declined], ["failed", DONE_LINES.failed], [null, DONE_LINES.neutral]] as const) {
      expect(doneOutcome(connection)).toEqual({ line, close: false });
      const html = await donePage(connection).text();
      expect(html).toContain(line);
      expect(html).not.toContain("<script");
    }
  });

  it("names nobody, links nowhere, and reads nothing but the outcome", async () => {
    const html = await donePage("ok").text();
    expect(html).not.toMatch(/Get MCP Ads|ChatGPT|<a |href=|http/i);
    expect((await donePage("<script>alert(1)</script>").text())).not.toContain("alert");
    expect(donePage("ok").headers.get("location")).toBeNull();
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { MEDIA_PLAN_APP_HTML } from "../../src/media-plan/app-markup";

const labels = MEDIA_PLAN_APP_HTML.match(/var LABELS = \{([^}]*)\};/)![1];
const PLATFORMS = [...new Set([...labels.matchAll(/(\w+):\s*"/g)].map((m) => m[1]).concat(["amazon_ads", "apple_ads", "rtb_house"]))];
const INK = ["x_ads", "openai_ads", "apple_ads"];

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach((dom) => dom.window.close()));

async function mount(platforms: string[], theme: "light" | "dark") {
  const view = JSON.parse(readFileSync(join(__dirname, "..", "fixtures", "media-plan-app", "validated.json"), "utf8"));
  view.summary.platforms = platforms.map((platform) => ({ platform, lines: 1, budget: 100, campaigns: 1, adSets: 1, ads: 1, ready: 1, blocked: 0 }));
  let w: any;
  const deliver = (data: any) => w.dispatchEvent(new w.MessageEvent("message", { source: host, data: { jsonrpc: "2.0", ...data } }));
  const host = {
    postMessage(m: any) {
      if (m.id === undefined) return;
      const result = m.method === "ui/initialize" ? { protocolVersion: "2026-01-26", hostInfo: { name: "Claude", version: "1" }, hostCapabilities: {}, hostContext: { theme } } : {};
      queueMicrotask(() => deliver({ id: m.id, result }));
    },
  };
  const dom = new JSDOM(MEDIA_PLAN_APP_HTML, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
    url: "https://sandbox.test",
    beforeParse(window: any) {
      w = window;
      Object.defineProperty(window, "parent", { value: host });
      window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    },
  });
  windows.push(dom);
  await new Promise((r) => setTimeout(r, 0));
  deliver({ method: "ui/notifications/tool-result", params: { structuredContent: view, content: [{ type: "text", text: "plan" }] } });
  await new Promise((r) => setTimeout(r, 0));
  return (p: string) => w.document.querySelector(`.plat[data-platform="${p}"] .phead .logo`) as HTMLElement | null;
}

describe("media plan card platform marks", () => {
  it("knows every platform it can show", () => {
    expect(PLATFORMS).toEqual(expect.arrayContaining(["meta_ads", "tiktok_ads", "google_ads", "snapchat_ads", "pinterest_ads", "linkedin_ads", "reddit_ads", "bing_ads", "x_ads", "openai_ads", "amazon_ads", "apple_ads"]));
  });

  for (const theme of ["light", "dark"] as const) {
    it(`draws each platform's own mark, never a letter (${theme})`, async () => {
      const tile = await mount([...PLATFORMS, "mystery_ads"], theme);
      for (const p of PLATFORMS) {
        const t = tile(p);
        expect(t, p).not.toBeNull();
        expect(t!.querySelector(".mono"), `${p} fell back to a letter`).toBeNull();
        expect(t!.querySelectorAll("svg path").length, p).toBeGreaterThan(0);
        expect(t!.querySelector("image, use, foreignObject"), p).toBeNull();
        expect(t!.innerHTML, p).not.toMatch(/https?:|href=/);
      }
      expect(tile("mystery_ads")!.querySelector(".mono")?.textContent).toBe("M");
    });
  }

  it("paints black-and-white brands in the tile's text colour, so they follow the theme", async () => {
    const tile = await mount(INK, "dark");
    for (const p of INK) {
      const fills = [...tile(p)!.querySelectorAll("svg path")].map((n) => n.getAttribute("fill"));
      expect(fills.length, p).toBeGreaterThan(0);
      expect(fills, p).toEqual(fills.map(() => "currentColor"));
    }
  });
});

describe("media plan card stays current and speaks the person's language", () => {
  const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "..", "fixtures", "media-plan-app", `${name}.json`), "utf8"));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function host(view: any, locale: string) {
    let w: any, answer = view;
    const sent: any[] = [];
    const deliver = (data: any) => w.dispatchEvent(new w.MessageEvent("message", { source: parent, data: { jsonrpc: "2.0", ...data } }));
    const parent = {
      postMessage(m: any) {
        sent.push(m);
        if (m.id === undefined) return;
        const result = m.method === "ui/initialize"
          ? { protocolVersion: "2026-01-26", hostInfo: { name: "Claude", version: "1" }, hostCapabilities: { serverTools: {}, message: { text: {} }, updateModelContext: { structuredContent: {} } }, hostContext: { theme: "light", locale } }
          : m.method === "tools/call" ? { structuredContent: answer, content: [{ type: "text", text: "ok" }] } : {};
        queueMicrotask(() => deliver({ id: m.id, result }));
      },
    };
    const dom = new JSDOM(MEDIA_PLAN_APP_HTML, {
      runScripts: "dangerously", pretendToBeVisual: true, url: "https://sandbox.test",
      beforeParse(window: any) { w = window; Object.defineProperty(window, "parent", { value: parent }); window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); },
    });
    windows.push(dom);
    await wait(0);
    deliver({ method: "ui/notifications/tool-result", params: { structuredContent: view, content: [{ type: "text", text: "plan" }] } });
    await wait(0);
    const $ = (sel: string) => w.document.querySelector(sel) as HTMLElement | null;
    return {
      $, sent,
      answer(v: any) { answer = v; },
      messages: () => sent.filter((m) => m.method === "ui/message").map((m) => m.params.content[0].text as string),
      reads: () => sent.filter((m) => m.method === "tools/call" && m.params.name === "get_media_plan"),
      click: (sel: string) => $(sel)!.click(),
    };
  }

  it("writes its requests and its own words in English for a French host", async () => {
    const h = await host(fixture("done"), "fr-FR");
    expect(h.$("#acts .primary")!.textContent).toBe("Fix in chat");
    h.click('#acts [data-act="fix"]');
    await wait(50);
    const [msg] = h.messages();
    expect(msg).toMatch(/^Help me fix what was refused in the launch of media plan “Halvane FA27”: TikTok “1 ad in FR_BRD1854_REACH_TT_FR” in FR_HLV_AWA_XMAS_TT_202712/);
    expect(msg).toMatch(/Keep what was already created\.$/);
  });

  it("writes them in English for any other host", async () => {
    const h = await host(fixture("done"), "de-DE");
    h.click('#acts [data-act="fix"]');
    await wait(50);
    expect(h.messages()[0]).toMatch(/^Help me fix what was refused in the launch of media plan “Halvane FA27”: TikTok “1 ad in FR_BRD1854_REACH_TT_FR” in FR_HLV_AWA_XMAS_TT_202712/);
  });

  it("sends a request once, then reads the plan by itself until the conversation changes it", async () => {
    const done = fixture("done"), fixed = fixture("proposed");
    fixed.plan.revision = 7; fixed.launches[0].revision = 2;
    const h = await host(done, "en-US");
    await wait(1800);
    expect(h.reads()).toHaveLength(1);
    h.click('#acts [data-act="fix"]');
    await wait(50);
    const fix = h.$('#acts [data-act="fix"]')!;
    expect(fix.textContent).toBe("Added to chat");
    expect(fix.getAttribute("aria-disabled")).toBe("true");
    fix.click();
    await wait(50);
    expect(h.messages()).toHaveLength(1);
    h.answer(fixed);
    for (let i = 0; i < 80 && !h.$('#acts [data-act="launch"]'); i++) await wait(100);
    expect(h.reads()).toHaveLength(2);
    expect(h.$('#acts [data-act="launch"]')).not.toBeNull();
    expect(h.$(".errs")).toBeNull();
    expect(h.$("#notice")!.textContent).toMatch(/^Updated with the latest changes at /);
    expect(h.reads().every((m) => JSON.stringify(m.params.arguments) === JSON.stringify({ plan_id: done.plan.id }))).toBe(true);
  }, 15000);
});

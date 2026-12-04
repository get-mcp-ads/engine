import { describe, expect, it } from "vitest";
import { appGuidance, CARD_FOLLOW_UPS, followGuidance } from "../src/app-guidance";
import { listTools } from "../src/gateway";
import { LAUNCHER_HTML } from "../src/launcher/app-markup";
import { SHEET_APP_HTML } from "../src/sheet-app-markup";
import { SOURCE_HTML } from "../src/launcher/source-app";

const card = { ui: { resourceUri: "ui://get-mcp-ads/sheet-export-abc.html" } };

describe("what the assistant does while a card is on screen", () => {
  it("lets the card confirm an export or a launch, with one way back through the chat", () => {
    const sheet = appGuidance("prepare_sheet_export", card)!;
    expect(sheet).toContain("Create export button");
    expect(sheet).toContain("Do not ask them to confirm in chat");
    expect(sheet).toContain("call start_sheet_export with this revision");
    const launch = appGuidance("prepare_campaign_launch", card)!;
    expect(launch).toContain("Do not restate the proposal or ask for approval in chat");
    expect(launch).toContain("publish_campaign_launch with this revision and approvalHash");
  });

  it("asks for the takeaway, not the numbers again, under a card of figures", () => {
    for (const name of ["open_daily_trends", "get_creative_performance", "open_creative_review", "open_business_review"]) {
      expect(appGuidance(name, card)).toContain("do not re-list items or rewrite the numbers");
    }
  });

  it("says nothing when no card renders, or for a tool without a card", () => {
    expect(appGuidance("prepare_sheet_export", undefined)).toBeNull();
    expect(appGuidance("prepare_sheet_export", { ui: { resourceUri: "" } })).toBeNull();
    expect(appGuidance("meta_get_insights", card)).toBeNull();
    expect(appGuidance("start_sheet_export", card)).toBeNull();
  });

  it("keeps one card per launch, media selection and export: what changes it answers in text", async () => {
    const account = { orgId: "x", clerkUserId: "u", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true } as const;
    const tools: any[] = await listTools(null, account as any, undefined, {} as any, { catalog: "complete" } as any);
    const uri = (name: string) => tools.find(t => t.name === name)?._meta?.ui?.resourceUri;
    for (const name of ["prepare_campaign_launch", "open_campaign_launch", "duplicate_campaign_launch", "prepare_campaign_duplicate", "prepare_study_ads",
      "list_launcher_source_files", "list_launcher_account_media", "import_launcher_media_from_link",
      "prepare_sheet_export", "open_sheet_export", "open_media_plan"]) expect(uri(name), name).toMatch(/^ui:\/\//);
    for (const name of CARD_FOLLOW_UPS) {
      const tool = tools.find(t => t.name === name);
      expect(tool, name).toBeDefined();
      expect(tool._meta.ui, name).toEqual({ visibility: ["model", "app"] });
    }
    expect(tools.find(t => t.name === "revise_campaign_launch")._meta["openai/fileParams"]).toEqual(["files"]);
  });

  it("tells the assistant the card on screen follows a change, without opening it again", () => {
    for (const name of CARD_FOLLOW_UPS) expect(followGuidance(name), name).toMatch(/do not open it again/i);
    expect(followGuidance("revise_campaign_launch")).toContain("publish_campaign_launch with this revision and approvalHash");
    expect(followGuidance("update_sheet_export")).toContain("start_sheet_export with this revision");
    expect(followGuidance("prepare_campaign_launch")).toBeNull();
    expect(followGuidance("meta_get_insights")).toBeNull();
  });

  it("gives each card the same follow-up tools as the server, so a copy opened by an older tool list steps aside", () => {
    const listed = (html: string) => JSON.parse(html.match(/FOLLOW_UP_TOOLS ?= ?(\[[^\]]*\])/)![1]) as string[];
    const cards = { launcher: listed(LAUNCHER_HTML), sheet: listed(SHEET_APP_HTML), media: listed(SOURCE_HTML) };
    expect(cards.launcher.every(n => /campaign_launch/.test(n))).toBe(true);
    expect(cards.sheet.every(n => /sheet_export/.test(n))).toBe(true);
    expect(cards.media.every(n => /launcher_media/.test(n))).toBe(true);
    const all = [...cards.launcher, ...cards.sheet, ...cards.media];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...CARD_FOLLOW_UPS].sort());
  });
});

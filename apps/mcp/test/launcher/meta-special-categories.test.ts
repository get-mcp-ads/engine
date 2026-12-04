import { describe, expect, it, vi } from "vitest";
import { metaSpecialCategoryNotes } from "../../src/launcher/meta-special-categories";
import { launcherWorkspace } from "../../src/launcher/workspace";
import type { ExecuteTool } from "../../src/launcher/engine";
import { metaPlan, memoryStore } from "./fixtures";

function plan(categories?: string[], countries?: string[], groupCountries = ["FR"]) {
  const p = metaPlan();
  const steps = p.targets[0].steps;
  const campaign = steps.find(s => s.id === "campaign")!, group = steps.find(s => s.id === "group")!;
  if (categories) campaign.arguments.specialAdCategories = categories;
  if (countries) campaign.arguments.specialAdCategoryCountry = countries;
  ((group.arguments.configuration as Record<string, any>).targeting.geo_locations.countries = groupCountries);
  return p;
}

describe("Meta special ad categories before approval", () => {
  it("says nothing for a campaign without a special category", () => {
    expect(metaSpecialCategoryNotes(plan())).toEqual([]);
    expect(metaSpecialCategoryNotes(plan(["NONE"]))).toEqual([]);
  });

  it("notes the non-discrimination certification for housing, employment and financial products", () => {
    const notes = metaSpecialCategoryNotes(plan(["EMPLOYMENT", "FINANCIAL_PRODUCTS_SERVICES"], ["US"]));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('campaign "Autumn" declares the special ad categories EMPLOYMENT, FINANCIAL_PRODUCTS_SERVICES');
    expect(notes[0]).toContain("non-discrimination policy certification");
    expect(notes[0]).toContain("retry_campaign_launch_step");
  });

  it("notes the political ads authorisation, and the EU stop when the campaign or its ad sets target the EU", () => {
    const [outside] = metaSpecialCategoryNotes(plan(["ISSUES_ELECTIONS_POLITICS"], ["US"], ["US"]));
    expect(outside).toContain("social issues, elections or politics");
    expect(outside).not.toContain("European Union");
    const [eu] = metaSpecialCategoryNotes(plan(["ISSUES_ELECTIONS_POLITICS"], ["US"], ["FR", "DE"]));
    expect(eu).toContain("European Union from October 2025, and this campaign targets FR, DE");
  });

  it("skips created campaigns and pause proposals", () => {
    const p = plan(["HOUSING"]);
    expect(metaSpecialCategoryNotes(p, (_t, s) => s.id === "campaign")).toEqual([]);
    expect(metaSpecialCategoryNotes({ ...p, intent: "pause" })).toEqual([]);
  });

  it("joins the proposal notes in prepare_campaign_launch, reads nothing from Meta and saves the proposal", async () => {
    const env = { LAUNCHER_MODE: "production" }, accessible = async () => {};
    const owner = { orgId: "org", clerkUserId: "user", plan: "pro" as const, orgCreatedAt: "2026-01-01", permission: "write" as const };
    const { store, records } = await memoryStore(plan());
    const call = vi.fn<ExecuteTool>(async () => { throw new Error("no provider call expected"); });
    const before = records.size;
    const view = await launcherWorkspace("prepare_campaign_launch", { requestId: crypto.randomUUID(), plan: plan(["CREDIT"], ["US"], ["US"]) }, { store, account: owner, env: env as never, accessible, call }) as { notes: string[] };
    expect(records.size).toBe(before + 1);
    expect(call).not.toHaveBeenCalled();
    expect(view.notes.some(n => n.includes("non-discrimination policy certification"))).toBe(true);
  });
});

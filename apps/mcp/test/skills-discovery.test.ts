import { describe, expect, it } from "vitest";
import SKILLS from "../src/generated/skills.json";
import { callTool, gatewayCatalogue } from "../src/gateway";
import { allTools } from "../src/registry";
import type { BoundAccount } from "../src/types";

const account: BoundAccount = {
  orgId: "00000000-0000-4000-8000-000000000001",
  orgName: "Test",
  plan: "free",
  orgCreatedAt: new Date().toISOString(),
  tokenId: "t",
  clientName: "test",
};

const env = {} as never;

async function call(name: string, args: Record<string, unknown>) {
  const result = await callTool(name, args, account, null, env);
  const first = (result as { content: { text: string }[] }).content[0];
  return JSON.parse(first.text);
}

describe("skill discovery", () => {
  it("embeds the whole catalog", () => {
    expect(SKILLS.length).toBeGreaterThanOrEqual(200);
  });

  it("finds by need, not by slug", async () => {
    const fatigue = await call("search_skills", { query: "creative fatigue" });
    expect(fatigue.skills.map((s: { slug: string }) => s.slug)).toContain("creative-fatigue");

    const drop = await call("search_skills", { query: "why did spend drop" });
    expect(drop.skills.length).toBeGreaterThan(0);
    expect(drop.skills.some((s: { slug: string }) => s.slug.includes("spend-drop"))).toBe(true);
  });

  it("filters by platform", async () => {
    const meta = await call("search_skills", { query: "budget", platform: "meta_ads" });
    expect(meta.skills.length).toBeGreaterThan(0);
    const full = (SKILLS as { slug: string; required_sources: string[]; optional_sources: string[] }[]);
    for (const s of meta.skills) {
      const record = full.find((x) => x.slug === s.slug)!;
      expect(
        record.required_sources.includes("meta_ads") ||
          record.optional_sources.includes("meta_ads") ||
          record.required_sources.length === 0,
        s.slug,
      ).toBe(true);
    }
  });

  it("ranks deep contracts before recipes at equal score", async () => {
    const all = await call("search_skills", {});
    const tiers = all.skills.map((s: { tier: string }) => s.tier);
    const firstRecipe = tiers.indexOf("recipe");
    const lastDeep = tiers.lastIndexOf("deep");
    if (firstRecipe !== -1 && lastDeep !== -1) expect(lastDeep).toBeLessThan(firstRecipe);
  });

  it("returns the whole contract, rules and pitfalls included", async () => {
    const skill = await call("get_skill", { slug: "creative-fatigue" });
    expect(skill.decision_rules.length).toBeGreaterThanOrEqual(3);
    expect(skill.failure_modes.length).toBeGreaterThan(0);
    expect(skill.human_boundary.length).toBeGreaterThan(0);
    expect(skill.when_not_to_use.length).toBeGreaterThan(0);
  });

  it("cleanly rejects an unknown slug", async () => {
    const result = await callTool("get_skill", { slug: "nope" }, account, null, env);
    expect((result as { isError?: boolean }).isError).toBe(true);
  });

  it("cites only real tools in the embedded catalog", () => {
    const names = new Set([...allTools(), ...gatewayCatalogue()].map((t: { name: string }) => t.name));
    const ghosts = SKILLS.flatMap((s) =>
      s.procedure.flatMap((p) => p.tools.filter((t) => !names.has(t)).map((t) => `${s.slug}: ${t}`)),
    );
    expect(ghosts).toEqual([]);
  });
});

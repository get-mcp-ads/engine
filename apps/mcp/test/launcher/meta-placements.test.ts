import { describe, expect, it } from "vitest";
import { validatePlan } from "../../src/launcher/policy";
import { launcherError } from "../../src/launcher/errors";
import type { LaunchPlan } from "../../src/launcher/schema";
import { metaPlan } from "./fixtures";

function withTargeting(extra: Record<string, unknown>): LaunchPlan {
  const plan = metaPlan(), group = plan.targets[0].steps.find(s => s.id === "group")!;
  const configuration = group.arguments.configuration as Record<string, any>;
  configuration.targeting = { ...configuration.targeting, ...extra };
  return plan;
}

describe("retired Meta placements, before approval", () => {
  it("refuses Facebook video feeds and Instagram Explore in an ad set", () => {
    const plan = withTargeting({ publisher_platforms: ["facebook", "instagram"], facebook_positions: ["feed", "video_feeds"], instagram_positions: ["stream", "explore"] });
    let error: unknown;
    try { validatePlan(plan); } catch (e) { error = e; }
    expect((error as { code?: string }).code).toBe("PLACEMENT_RETIRED");
    expect(String((error as Error).message)).toMatch(/Meta step "Create France audience": Meta no longer serves Facebook video feeds.*Instagram Explore feed.*"video_feeds" from configuration\.targeting\.facebook_positions, "explore" from configuration\.targeting\.instagram_positions/);
    const shown = JSON.parse(launcherError(error, { plan: "pro" } as never, {} as never).content[0].text);
    expect(shown.error.code).toBe("PLACEMENT_RETIRED");
    expect(shown.draftPreserved).toBe(true);
  });
  it("refuses Messenger Stories and a retired position in a creative placement rule", () => {
    expect(() => validatePlan(withTargeting({ publisher_platforms: ["facebook", "messenger"], facebook_positions: ["feed"], messenger_positions: ["story"] }))).toThrow(/Messenger Stories/);
    const plan = metaPlan(), creative = plan.targets[0].steps.find(s => s.id === "creative")!;
    (creative.arguments.spec as Record<string, unknown>).asset_feed_spec = { asset_customization_rules: [{ customization_spec: { publisher_platforms: ["instagram"], instagram_positions: ["explore"] } }] };
    expect(() => validatePlan(plan)).toThrow(/Meta step "Create image creative".*"explore" from spec\.asset_feed_spec\.asset_customization_rules\[0\]\.customization_spec\.instagram_positions/);
  });
  it("accepts current placements, Explore home included", () => {
    expect(() => validatePlan(withTargeting({ publisher_platforms: ["facebook", "instagram"], facebook_positions: ["feed", "facebook_reels"], instagram_positions: ["stream", "explore_home", "reels"] }))).not.toThrow();
  });
});

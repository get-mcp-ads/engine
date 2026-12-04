import { describe, expect, it } from "vitest";
import { launchIssue } from "../src/cockpit";

describe("launch issue", () => {
  it("names the first refused or uncertain step, its platform and the provider's first sentence", () => {
    const issue = launchIssue([
      { platform: "reddit_ads", steps: [{ status: "succeeded", label: "Campaign" }] },
      { platform: "x_ads", steps: [
        { status: "succeeded", label: "Campaign" },
        { status: "blocked", label: "Line item", tool: "x_ads_create_line_item", error: "X refused the line item. The account needs premium verification before it can deliver. Saved IDs: 9xdemo." },
        { status: "unknown", label: "Promoted post" },
      ] },
    ]);
    expect(issue).toEqual({ platform: "x_ads", kind: "refused", step: "Line item", message: "X refused the line item." });
  });

  it("says the outcome is unknown when an interrupted step left no message", () => {
    expect(launchIssue([{ platform: "meta_ads", steps: [{ status: "unknown", tool: "meta_create_ad" }] }]))
      .toEqual({ platform: "meta_ads", kind: "uncertain", step: "meta_create_ad", message: "The outcome of this step is unknown." });
    expect(launchIssue([{ platform: "meta_ads", steps: [{ status: "succeeded" }] }])).toBeNull();
  });
});

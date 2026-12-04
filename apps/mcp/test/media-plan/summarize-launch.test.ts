import { describe, expect, it, vi } from "vitest";
import { summarizeLaunch } from "../../src/media-plan/tools";

const view = (steps: Record<string, unknown>[]) => ({ id: "l1", revision: 2, approvalHash: "h", title: "Plan", status: "needs_attention", targets: [{ id: "meta", platform: "meta_ads", steps: steps.map(s => ({ phase: "build", arguments: {}, ...s })) }] });
const lines = { "meta/c0": ["line-a"], "meta/c0s0a0": ["line-a"] };

describe("a media plan launch read for the card", () => {
  it("shows a step refused again after an amendment as a failure, and an uncertain one as such", () => {
    const amended = { superseded: { status: "blocked", error: "First refusal" } };
    const s = summarizeLaunch(view([
      { id: "c0", label: "Campaign", tool: "meta_create_campaign", status: "succeeded" },
      { id: "c0s0a0", label: "Ad A", tool: "meta_create_ad", status: "blocked", error: "Refused again", ...amended },
      { id: "c0s0a1", label: "Ad B", tool: "meta_create_ad", status: "unknown", ...amended },
    ]), ["line-a"], lines);
    expect(s.failed).toBe(2);
    expect(s.errors.map(e => e.message)).toEqual(["Refused again", "Outcome unknown: reconcile before any retry."]);
    expect(s.byLine["line-a"].failed).toBe(1);
  });
  it("does not count an amended step that is pending again or done", () => {
    const s = summarizeLaunch(view([
      { id: "c0s0a0", label: "Ad A", tool: "meta_create_ad", status: "pending", superseded: { status: "blocked" } },
      { id: "c0s0a1", label: "Ad B", tool: "meta_create_ad", status: "succeeded", superseded: { status: "blocked" } },
    ]), ["line-a"], lines);
    expect(s.failed).toBe(0);
    expect(s.created.ads).toBe(1);
  });
  it("gives each waiting platform its earliest resume time, and nothing once that time has passed", () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-31T08:00:00Z"));
    const s = summarizeLaunch(view([
      { id: "c0s0a0", label: "Ad A", tool: "meta_create_ad", status: "waiting", retryAt: "2026-10-31T08:10:00Z" },
      { id: "c0s0a1", label: "Ad B", tool: "meta_create_ad", status: "waiting", retryAt: "2026-10-31T08:05:00Z" },
      { id: "c0s0a2", label: "Ad C", tool: "meta_create_ad", status: "waiting", retryAt: "2026-10-31T07:55:00Z" },
    ]), ["line-a"], lines);
    expect(s.waiting).toEqual([{ platform: "meta_ads", label: "Meta", retryAt: "2026-10-31T08:05:00Z" }]);
    vi.useRealTimers();
  });
});

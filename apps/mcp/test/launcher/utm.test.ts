import { describe, expect, it, vi } from "vitest";
import { destinationNotes, renderUtm, withClientUtm, withParams } from "../../src/launcher/utm";
import type { LaunchPlan } from "../../src/launcher/schema";
import { validateContract } from "../../src/launcher/contract";

const plan = (platform: string, args: Record<string, unknown>) => ({
  version: 1, assets: [],
  targets: [{ id: "t1", platform, accountId: "act_1", currency: "EUR", formats: ["image"], steps: [{ id: "ad1", label: "Ad", tool: "x", arguments: args }] }],
}) as unknown as LaunchPlan;
const saved = (utm: Record<string, string>) => () => ({ clientKey: "acme", utm });

describe("the client's UTM parameters on a direct launch", () => {
  it("adds them to every destination, as Meta and TikTok macros for the names, and never replaces one already there", () => {
    const meta = withClientUtm(plan("meta_ads", { creative: { object_story_spec: { link_data: { link: "https://shop.example/bf?utm_source=ig", call_to_action: { value: { link: "https://shop.example/bf#top" } } } } } }),
      saved({ utm_source: "facebook", utm_medium: "paid_social", utm_campaign: "{campaign}" }));
    const spec = (meta.plan.targets[0].steps[0].arguments as any).creative.object_story_spec.link_data;
    expect(spec.link).toBe("https://shop.example/bf?utm_source=ig&utm_medium=paid_social&utm_campaign={{campaign.name}}");
    expect(spec.call_to_action.value.link).toBe("https://shop.example/bf?utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}#top");
    expect(meta.notes.join(" ")).toMatch(/acme were added to 2 destination URLs/);
    expect(meta.plan.provenance?.["t1/ad1/creative/object_story_spec/link_data/link"]).toMatchObject({ source: "client_settings", reference: expect.stringMatching(/UTM parameters of acme/) });
    expect(meta.plan.provenance?.["t1/ad1/creative/object_story_spec/link_data/call_to_action/value/link"]).toMatchObject({ source: "client_settings" });
    expect(Object.keys(meta.plan.provenance ?? {}).every((k) => !k.endsWith("/utm"))).toBe(true);
    expect(() => validateContract(meta.plan)).not.toThrow();
    expect(renderUtm("tiktok_ads", { utm_content: "{ad}" }).params).toEqual([["utm_content", "__CID_NAME__"]]);
  });

  it("leaves out a named value a platform cannot fill, and says so", () => {
    const google = withClientUtm(plan("google_ads", { ad: { finalUrls: ["https://shop.example/"] } }), saved({ utm_source: "google", utm_campaign: "{campaign}" }));
    expect((google.plan.targets[0].steps[0].arguments as any).ad.finalUrls).toEqual(["https://shop.example/?utm_source=google"]);
    expect(google.notes.join(" ")).toMatch(/utm_campaign not added/);
  });

  it("touches nothing without a saved template, nor an app store link, nor a step already created", () => {
    const none = withClientUtm(plan("meta_ads", { link: "https://shop.example/" }), null);
    expect((none.plan.targets[0].steps[0].arguments as any).link).toBe("https://shop.example/");
    expect(none.urls).toEqual(["https://shop.example/"]);
    expect(withParams("https://apps.apple.com/us/app/id1", [["utm_source", "x"]])).toBe("https://apps.apple.com/us/app/id1");
    const kept = withClientUtm(plan("meta_ads", { link: "https://shop.example/" }), saved({ utm_source: "facebook" }), () => true);
    expect((kept.plan.targets[0].steps[0].arguments as any).link).toBe("https://shop.example/");
  });

  it("never changes a URL the request requires exactly, and says so, so the proposal still validates", () => {
    const p = plan("meta_ads", { creative: { object_story_spec: { link_data: { link: "https://shop.example/bf", call_to_action: { value: { link: "https://shop.example/bf" } } } } } });
    (p as any).requirements = { fields: [{ targetId: "t1", stepId: "ad1", path: "/creative/object_story_spec/link_data/link", value: "https://shop.example/bf", reason: "Same destination." }] };
    const out = withClientUtm(p, saved({ utm_source: "facebook" }));
    const spec = (out.plan.targets[0].steps[0].arguments as any).creative.object_story_spec.link_data;
    expect(spec.link).toBe("https://shop.example/bf");
    expect(spec.call_to_action.value.link).toBe("https://shop.example/bf?utm_source=facebook");
    expect(out.notes.join(" ")).toMatch(/t1\/ad1\/creative\/object_story_spec\/link_data\/link: the client's UTM parameters were not added, because the request requires this exact URL/);
    expect(() => validateContract(out.plan)).not.toThrow();
  });

  it("flags a destination that answers 404 or nothing, without blocking, and never reads a local address", async () => {
    const fetchPage = vi.fn(async (input: RequestInfo | URL) => String(input).includes("gone") ? new Response("", { status: 404 }) : new Response(""));
    const notes = await destinationNotes(["https://shop.example/gone?utm_source=x", "https://shop.example/ok", "http://127.0.0.1/admin"], fetchPage as unknown as typeof fetch);
    expect(notes).toEqual(["https://shop.example/gone answers 404: the platform will refuse the ad, or send people to a missing page. Correct the destination before approving."]);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });
});

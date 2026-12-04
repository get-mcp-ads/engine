import { describe, expect, it } from "vitest";
import { amendSteps } from "../../src/launcher/amend";
import { validatePlan } from "./accept";
import { planSchema, stepKey, type Launch, type LaunchPlan } from "../../src/launcher/schema";
import { amendedPlan } from "../../src/media-plan/amend";
import { composeMultisources } from "./multisources";

describe("preparing a refused plan launch again", () => {
  const composed = () => composeMultisources().c.proposals[0];
  const fixed = () => planSchema.parse(composed().plan) as LaunchPlan;
  const lines = composed().stepLines;
  const refusedOnly = (k: string) => !!lines[k]?.length && lines[k].every(id => id === "fr-meta-vv-lnch");
  const approved = (): Launch => {
    const plan = structuredClone(fixed());
    const meta = plan.targets.find(t => t.platform === "meta_ads")!;
    const set = meta.steps.find(s => s.tool === "meta_create_adset" && (s.arguments as any).configuration.optimization_goal === "THRUPLAY")!;
    delete (set.arguments as any).configuration.promoted_object; delete (set.arguments as any).configuration.destination_type;
    const refused = meta.steps.findIndex(s => s.tool === "meta_create_ad" && JSON.stringify(s.arguments).includes(`"${set.id}#`));
    const steps = Object.fromEntries(plan.targets.flatMap(t => t.steps.map((s, i) => [stepKey(t, s), t !== meta || i < refused ? { status: "succeeded", result: { id: `n${i}` } } : i === refused ? { status: "blocked", result: { applied: false, outcome: "rejected", error: "Your campaign must include an ad set with a selected object to promote" } } : { status: "pending" }])));
    return { id: "00000000-0000-4000-8000-0000000000aa", revision: 1, hash: "a".repeat(64), requestId: "r", plan, approvedAt: "2026-10-31T13:27:47Z", createdAt: "2026-10-31T13:27:13Z", steps } as unknown as Launch;
  };

  it("keeps every created object, adds the ad set written anew beside the old one, and moves its ads onto it", () => {
    const launch = approved(), next = composed().plan;
    const { plan, renamed } = amendedPlan(launch, next, refusedOnly);
    const parsed = planSchema.parse({ ...plan, assets: plan.assets!.map(a => (a as any).reuse ? { ...launch.plan.assets.find(s => s.id === a.id)!, name: a.name } : a) }) as LaunchPlan;
    expect(() => validatePlan(parsed)).not.toThrow();
    expect(() => amendSteps(launch, parsed)).not.toThrow();
    const [[from, to]] = [...renamed];
    expect(to).toBe(`${from}r2`);
    const meta = parsed.targets.find(t => t.platform === "meta_ads")!, id = to.split("/")[1], old = from.split("/")[1];
    expect(meta.steps.find(s => s.id === old)).toEqual(launch.plan.targets.find(t => t.platform === "meta_ads")!.steps.find(s => s.id === old));
    expect(parsed.requirements?.dailyBudget?.maximum).toBe(launch.plan.requirements!.dailyBudget!.maximum + 5);
    expect((meta.steps.find(s => s.id === id)!.arguments as any).configuration).toMatchObject({ destination_type: "ON_VIDEO", promoted_object: { page_id: "9900000000000101" } });
    const ads = meta.steps.filter(s => s.tool === "meta_create_ad" && JSON.stringify(s.arguments).includes(`#/result/id`) && (JSON.stringify(s.arguments).includes(`"${id}#`) || JSON.stringify(s.arguments).includes(`"${old}#`)));
    expect(ads.length).toBe(2);
    expect(ads.every(a => JSON.stringify(a.arguments).includes(`"${id}#`))).toBe(true);
    expect(plan.assets!.every(a => (a as any).reuse === true)).toBe(true);
  });

  it("keeps the media of a created step that the new composition no longer uses", () => {
    const launch = approved(), next = structuredClone(composed().plan);
    const meta = launch.plan.targets.find(t => t.platform === "meta_ads")!;
    const used = meta.steps.filter(st => launch.steps[stepKey(meta, st)]?.status === "succeeded").map(st => JSON.stringify(st.arguments).match(/"\$asset":"([^"]+)"/)?.[1]).find(Boolean)!;
    next.assets = next.assets!.filter(a => a.id !== used);
    const { plan } = amendedPlan(launch, next, refusedOnly);
    expect(plan.assets!.find(a => a.id === used)).toMatchObject({ id: used, reuse: true });
  });

  it("leaves every created object of a line that was not refused as it was, even written differently now", () => {
    const launch = approved(), next = composed().plan;
    const tiktok = next.targets.find(t => t.platform === "tiktok_ads")!;
    const ads = tiktok.steps.find(s => s.tool === "tiktok_create_ads")!;
    (ads.arguments as any).configuration.creatives[0].landing_page_url += "&utm_term=changed";
    const { plan, renamed } = amendedPlan(launch, next, refusedOnly);
    expect([...renamed.keys()].every(k => k.startsWith("meta_"))).toBe(true);
    const kept = plan.targets.find(t => t.platform === "tiktok_ads")!.steps.find(s => s.id === ads.id)!;
    expect(kept).toEqual(launch.plan.targets.find(t => t.platform === "tiktok_ads")!.steps.find(s => s.id === ads.id));
    expect(() => amendSteps(launch, planSchema.parse({ ...plan, assets: plan.assets!.map(a => (a as any).reuse ? { ...launch.plan.assets.find(s => s.id === a.id)!, name: a.name } : a) }) as LaunchPlan)).not.toThrow();
  });

  it("keeps the approved cap covering created objects on a later amendment where nothing is renamed", async () => {
    const first = approved(), next = composed().plan;
    const second = planSchema.parse(resolved(first, amendedPlan(first, next, refusedOnly).plan)) as LaunchPlan;
    const bing = second.targets.find(t => t.platform === "bing_ads")!, group = bing.steps.find(s => s.tool === "bing_create_ad_group")!;
    const steps = Object.fromEntries(second.targets.flatMap(t => t.steps.map(s => [stepKey(t, s), t === bing && s === group ? { status: "blocked", result: { applied: false, outcome: "rejected", error: "created nothing" } } : t === bing && s.id.startsWith(group.id) ? { status: "pending" } : { status: "succeeded", result: { id: s.id } }])));
    const launch = { ...first, revision: 2, plan: second, steps } as unknown as Launch;
    const { plan, renamed } = amendedPlan(launch, composed().plan, k => k === `${bing.id}/${group.id}` || k.startsWith(`${bing.id}/${group.id}`));
    expect(renamed.size).toBe(0);
    const parsed = planSchema.parse(resolved(launch, plan)) as LaunchPlan;
    expect(parsed.requirements?.dailyBudget?.maximum).toBe(second.requirements!.dailyBudget!.maximum);
    expect(() => validatePlan(parsed)).not.toThrow();
    expect(() => amendSteps(launch, parsed)).not.toThrow();
  });
});

const resolved = (launch: Launch, plan: any) => ({ ...plan, assets: plan.assets.map((a: any) => a.reuse ? { ...launch.plan.assets.find(s => s.id === a.id)!, name: a.name } : a) });


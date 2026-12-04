import { describe, expect, it } from "vitest";
import { canonicalCta, tiktokCta } from "../../src/media-plan/cta";
import { documentSchema, type PlanDocument } from "../../src/media-plan/document";
import { startPlanMedia, withPlanMedia } from "../../src/media-plan/media";
import { mediaPlanError, readTranscription } from "../../src/media-plan/tools";

const FRAME = "https://next.frame.io/project/p/view/hero-916";
const DROPBOX = "https://www.dropbox.com/home/GMA?preview=GMA_Static_9x16.jpg";
const DRIVE = "https://drive.google.com/file/d/1abcdefghijk/view";
function doc(): PlanDocument {
  return documentSchema.parse({
    frame: { name: "T1", code: "T1", period: { start: "2027-01-04", end: "2027-03-28" }, currency: "EUR" },
    markets: [{ id: "FR", label: "France", countries: ["FR"], languages: ["fr"], timezone: "Europe/Paris", currency: "EUR" }],
    flights: [{ id: "t1", name: "T1", code: "T1", start: "2027-01-04", end: "2027-03-28" }],
    objectives: [{ id: "o", objective: "traffic" }],
    brands: [{ id: "b", name: "Brand", code: "B" }],
    creatives: [
      { id: "hero", name: "Hero 9:16", code: "HERO", format: "video", ratios: ["9:16"], source: { kind: "link", url: FRAME }, coverCreativeId: "cover", copy: [{ language: "fr", primaryText: "Texte", cta: "Learn more" }] },
      { id: "hero-bis", name: "Hero 9:16 bis", code: "HEROB", format: "video", ratios: ["9:16"], source: { kind: "link", url: FRAME } },
      { id: "cover", name: "Cover 9:16", code: "COV", format: "image", ratios: ["9:16"], source: { kind: "link", url: DROPBOX } },
      { id: "static", name: "Static 1:1", code: "ST", format: "image", ratios: ["1:1"], source: { kind: "link", url: DRIVE } },
    ],
    lines: [{ id: "l", label: "Line", platform: "tiktok_ads", brandId: "b", marketId: "FR", objectiveId: "o", campaignKey: "c", flightId: "t1", budget: { amount: 10, currency: "EUR", period: "daily" }, optimizationGoal: "link_clicks", destination: { type: "web", url: "https://example.com/" }, creativeIds: ["hero"] }],
  });
}
const lots: Record<string, { name: string; mime_type: string; state: string; byte_length: number }[]> = {
  "11111111-1111-4111-8111-111111111111": [{ name: "GMA_Hero_9x16.mp4", mime_type: "video/mp4", state: "ready", byte_length: 9_000_000 }],
  "22222222-2222-4222-8222-222222222222": [{ name: "GMA_Static_9x16.jpg", mime_type: "image/jpeg", state: "importing", byte_length: 300_000 }],
};
function fakeCall(seen: { name: string; args: any }[]) {
  return async (name: string, args: any) => {
    seen.push({ name, args });
    if (name === "import_launcher_media_from_link") {
      const link = args.links[0];
      if (link === DRIVE) return { structuredContent: { status: "action_required", blocked: [{ link, status: "picker_required", reason: "Choose it in Google Picker." }] } };
      return { structuredContent: { status: "importing", import: { id: link === FRAME ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222" } } };
    }
    if (name === "get_launcher_media_import") return { structuredContent: { import: { id: args.id }, files: (lots[args.id] ?? []).map((f, i) => ({ id: `${args.id.slice(0, 8)}-0000-4000-8000-00000000000${i}`, expires_at: "2026-11-02T20:00:00.000Z", ...f })) } };
    throw new Error(`unexpected ${name}`);
  };
}

describe("media of a plan copied by the server", () => {
  it("starts one copy per link, a shared link once, and keeps why a link cannot be copied", async () => {
    const seen: { name: string; args: any }[] = [], d = doc();
    await startPlanMedia(fakeCall(seen), d, "2026-10-31");
    expect(seen.filter(c => c.name === "import_launcher_media_from_link").map(c => c.args.links).sort((a, b) => String(a).localeCompare(String(b)))).toEqual([[FRAME], [DROPBOX], [DRIVE]].sort((a, b) => String(a).localeCompare(String(b))));
    const src = (id: string) => d.creatives.find(c => c.id === id)!.source as any;
    expect(src("hero").importId).toBe(src("hero-bis").importId);
    expect(src("static").issue).toEqual({ status: "picker_required", reason: "Choose it in Google Picker." });
    const again: typeof seen = [];
    await startPlanMedia(fakeCall(again), documentSchema.parse(JSON.parse(JSON.stringify(doc()))), "2026-10-31");
    expect(again.map(c => c.args.requestId).sort()).toEqual(seen.map(c => c.args.requestId).sort());
    expect(() => documentSchema.parse(d)).not.toThrow();
  });

  it("binds a ready file to its creative, waits for one being copied, and adds the named cover once it is copied", async () => {
    const seen: { name: string; args: any }[] = [], d = doc();
    await startPlanMedia(fakeCall(seen), d, "2026-10-31");
    let m = await withPlanMedia(fakeCall(seen), d);
    const hero = d.creatives.find(c => c.id === "hero")!;
    expect(hero.files).toEqual([{ role: "main", kind: "video", mimeType: "video/mp4", name: "GMA_Hero_9x16.mp4", mediaId: "11111111-0000-4000-8000-000000000000", ratio: "9:16", byteLength: 9_000_000 }]);
    expect(m).toMatchObject({ state: "copying", copying: 1, needsAction: 1, expiresAt: "2026-11-02T20:00:00.000Z" });
    expect(m.files.find(f => f.creativeId === "static")).toMatchObject({ state: "picker_required", provider: "google_drive" });
    expect(hero.files!.some(f => f.role === "cover")).toBe(false);
    lots["22222222-2222-4222-8222-222222222222"][0].state = "ready";
    const d2 = doc();
    await startPlanMedia(fakeCall([]), d2, "2026-10-31");
    m = await withPlanMedia(fakeCall([]), d2);
    expect(d2.creatives.find(c => c.id === "hero")!.files!.map(f => [f.role, f.name])).toEqual([["main", "GMA_Hero_9x16.mp4"], ["cover", "GMA_Static_9x16.jpg"]]);
    expect(m).toMatchObject({ state: "attention", copying: 0, ready: 3 });
    const d3 = doc();
    d3.creatives[0].files = [{ role: "main", kind: "video", mimeType: "video/mp4", mediaId: "33333333-3333-4333-8333-333333333333" }];
    await startPlanMedia(fakeCall([]), d3, "2026-10-31");
    await withPlanMedia(fakeCall([]), d3);
    expect(d3.creatives[0].files![0].mediaId).toBe("33333333-3333-4333-8333-333333333333");
  });
});

describe("copies that meet a source refreshing its access, or a copy gone", () => {
  it("copies one source's links one after another, and waits for the source's lease before trying again", async () => {
    const order: string[] = [], waits: number[] = [], refused = new Set<string>();
    let inFlight = 0, most = 0;
    const call = async (name: string, args: any) => {
      if (name !== "import_launcher_media_from_link") throw new Error(name);
      const link = args.links[0], source = new URL(link).hostname;
      order.push(source); inFlight++; most = Math.max(most, inFlight); await new Promise(r => setTimeout(r, 1)); inFlight--;
      if (source.includes("frame.io") && !refused.has(link)) { refused.add(link); return { structuredContent: { status: "action_required", blocked: [{ link, status: "unreadable", code: "SOURCE_RETRY", reason: "Source connection is refreshing." }] } }; }
      return { structuredContent: { status: "importing", import: { id: "66666666-6666-4666-8666-666666666666" } } };
    };
    const d = doc();
    d.creatives.push({ ...d.creatives[1], id: "hero-ter", source: { kind: "link", url: "https://next.frame.io/project/p/view/hero-169" } });
    await startPlanMedia(call, d, "2026-10-31", async ms => { waits.push(ms); });
    expect(d.creatives.filter(c => c.source.kind === "link" && c.id !== "static").every(c => (c.source as any).importId)).toBe(true);
    expect(waits).toEqual([2500, 2500]);
    expect(most).toBeLessThanOrEqual(3);
  });
  it("copies again, under today's import, a link that failed or whose copy is gone, and never waits while reading", async () => {
    const seen: string[] = [];
    const call = async (name: string, args: any) => {
      if (name === "get_launcher_media_import") return args.id === "77777777-7777-4777-8777-777777777777"
        ? { structuredContent: { import: { id: args.id }, files: [{ id: "88888888-8888-4888-8888-888888888888", name: "GMA_Hero_9x16.mp4", mime_type: "video/mp4", state: "purged", byte_length: 1 }] } }
        : { structuredContent: { import: { id: args.id }, files: [{ id: "99999999-9999-4999-8999-999999999999", name: "x", mime_type: "image/jpeg", state: "importing", byte_length: 1 }] } };
      seen.push(args.links[0]);
      return { structuredContent: { status: "importing", import: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } } };
    };
    const d = doc();
    (d.creatives[0].source as any).importId = "77777777-7777-4777-8777-777777777777";
    (d.creatives[3].source as any).issue = { status: "unreadable", reason: "Source connection is refreshing." };
    const m = await withPlanMedia(call, d, "2026-11-03");
    expect(seen.sort()).toEqual([DRIVE, DROPBOX, FRAME].sort());
    expect((d.creatives[0].source as any).importId).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect((d.creatives[3].source as any).issue).toBeUndefined();
    expect(m.files.every(f => f.state === "copying")).toBe(true);
  });
});

describe("calls to action read from the file", () => {
  it("reads the button as written into its code, however the agency spells it", () => {
    expect(["Learn more", "learn more", "Learn More!", "More info", "Find out more", "LEARN_MORE"].map(canonicalCta)).toEqual(Array(6).fill("LEARN_MORE"));
    expect(["Sign up", "Register", "sign-up"].map(canonicalCta)).toEqual(["SIGN_UP", "SIGN_UP", "SIGN_UP"]);
    expect(canonicalCta("Download")).toBe("DOWNLOAD");
    expect(canonicalCta("Shop now")).toBe("SHOP_NOW");
    expect(canonicalCta("Order now")).toBe("ORDER_NOW");
    expect(canonicalCta("See our special offer")).toBe("See our special offer");
    expect(documentSchema.shape.creatives.parse([{ id: "c", name: "C", code: "C", format: "image", source: { kind: "pending" }, copy: [{ language: "en", cta: "Learn more" }] }])[0].copy[0].cta).toBe("LEARN_MORE");
  });
  it("gives TikTok its own spelling of a plan code", () => {
    expect(tiktokCta("DOWNLOAD")).toBe("DOWNLOAD_NOW");
    expect(tiktokCta("LEARN_MORE")).toBe("LEARN_MORE");
    expect(tiktokCta("GET_DIRECTIONS")).toBeNull();
  });
});

describe("a transcription guessed from the tool's description", () => {
  it("reads the names an assistant reaches for as the document's own", () => {
    const raw = JSON.parse(JSON.stringify(doc()));
    raw.objectives[0].targets = [{ kpi: "cpc", value: 0.5, direction: "max", currency: "EUR" }];
    raw.lines[0].channel = "search";
    raw.rules = [{ id: "r-no-an", type: "placement_exclusion", description: "Meta: no Audience Network.", platforms: ["meta_ads"], params: { placements: ["audience_network"] }, enforcement: "block" }];
    raw.utm = { params: { utm_source: "{platformSource}" }, overwrite: false };
    const d = readTranscription(raw);
    expect(d.objectives[0].targets[0].metric).toBe("cpc");
    expect(d.lines[0].platformSubtype).toBe("search");
    expect(d.rules[0]).toMatchObject({ kind: "placement_exclusion", text: "Meta: no Audience Network.", scope: { platforms: ["meta_ads"] } });
    expect(d.utm?.overwriteExisting).toBe(false);
    expect(raw.lines[0].channel).toBe("search");
  });
  it("names every refused field at once, with the fields its object takes", () => {
    const raw = JSON.parse(JSON.stringify(doc()));
    raw.objectives[0].targets = [{ goal: 3 }];
    raw.lines[0].flavour = "x";
    let err: any;
    try { readTranscription(raw); } catch (e) { err = mediaPlanError(e); }
    const issues = err.error.issues as { path: string; expects?: string[] }[];
    expect(issues.find(i => i.path === "objectives.0.targets.0")?.expects).toEqual(expect.arrayContaining(["metric", "value", "direction"]));
    expect(issues.find(i => i.path === "lines.0")?.expects).toEqual(expect.arrayContaining(["platformSubtype", "creativeIds"]));
  });
});

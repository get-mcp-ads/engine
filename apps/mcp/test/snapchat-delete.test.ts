import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { allowedTools } from "../src/launcher/policy";

afterEach(() => vi.unstubAllGlobals());
const account = "e2388280-0000-4000-8000-000000000001";
const campaign = "7a544b38-3037-42ec-8514-464610058e8c", squad = "2c1f8a5e-1b0f-4a43-9c1e-7c8b6f5d4e3a", ad = "5d6e7f80-1a2b-4c3d-8e9f-0a1b2c3d4e5f";

function snap() {
  const state: Record<string, Record<string, unknown> | undefined> = {
    [`campaigns/${campaign}`]: { id: campaign, ad_account_id: account, name: "Test", status: "PAUSED" },
    [`adsquads/${squad}`]: { id: squad, campaign_id: campaign, name: "Test", status: "PAUSED" },
    [`ads/${ad}`]: { id: ad, ad_squad_id: squad, name: "Test", status: "PAUSED" },
  };
  const deletes: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const path = new URL(String(input)).pathname.replace("/v1/", "");
    const [collection, id] = path.split("/").slice(-2);
    const key = `${collection}/${id}`;
    if ((init.method ?? "GET").toUpperCase() === "DELETE") { deletes.push(path); state[key] = undefined; return Response.json({ request_status: "SUCCESS" }); }
    const value = state[key];
    if (!value) return new Response(JSON.stringify({ request_id: "r", request_status: "ERROR", error_code: "E3003", debug_message: "Resource can not be found" }), { status: 400 });
    return Response.json({ request_status: "SUCCESS", [collection]: [{ sub_request_status: "SUCCESS", [collection.slice(0, -1)]: value }] });
  }));
  return deletes;
}
const run = async (name: string, args: Record<string, unknown>) => {
  const r: any = await collect("snapchat_ads", { accessToken: "T" }).find(t => t.name === name)!.handler(args);
  return { isError: r.isError, data: JSON.parse(r.content[0].text) };
};

describe("Snapchat deletion", () => {
  it.each([
    ["snapchat_delete_campaign", { campaignId: campaign }, `campaigns/${campaign}`],
    ["snapchat_delete_adsquad", { adSquadId: squad }, `adsquads/${squad}`],
    ["snapchat_delete_ad", { adId: ad }, `ads/${ad}`],
  ])("%s previews, then sends DELETE and confirms the entity is gone", async (name, ids, path) => {
    const deletes = snap();
    const preview = await run(name, { adAccountId: account, ...ids });
    expect(preview.data).toMatchObject({ preview: true, permanent: true, deletes: { name: "Test" } });
    expect(deletes).toHaveLength(0);
    const done = await run(name, { adAccountId: account, ...ids, confirm: true });
    expect(deletes).toEqual([path]);
    expect(done.data).toMatchObject({ applied: true, verification: { confirmed: true } });
  });
  it("stays out of the Launcher", () => {
    for (const n of ["snapchat_delete_campaign", "snapchat_delete_adsquad", "snapchat_delete_ad"]) expect(allowedTools("snapchat_ads").map(t => t.name)).not.toContain(n);
  });
});

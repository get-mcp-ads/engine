import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { allowedTools } from "../src/launcher/policy";
import { DEFERRED_META_WRITES } from "../src/meta-writes";

afterEach(() => vi.unstubAllGlobals());
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
const run = async (name: string, args: Record<string, unknown>) => {
  const r: any = await collect("meta_ads", { accessToken: "T" }).find(t => t.name === name)!.handler(args);
  const text = r.content[0].text;
  return r.isError ? { isError: true, text } : JSON.parse(text);
};

function meta(owner = "111") {
  const writes: { url: string; body: string }[] = [];
  let status = "PAUSED";
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    if (init.method === "POST") { writes.push({ url: url.pathname, body: String(init.body) }); status = "DELETED"; return json({ success: true }); }
    if (url.pathname.endsWith("/act_111")) return json({ id: "act_111", currency: "USD" });
    if (url.searchParams.get("fields")?.includes("account_id")) return json({ id: "500", account_id: owner });
    return json({ id: "500", status, effective_status: status });
  }));
  return writes;
}

describe("Meta deletion", () => {
  it.each([
    ["meta_delete_campaign", "campaignId"],
    ["meta_delete_adset", "adSetId"],
    ["meta_delete_ad", "adId"],
  ] as const)("%s previews, then sets status DELETED and reads it back", async (name, param) => {
    const writes = meta();
    expect((await run(name, { [param]: "500", adAccountId: "act_111" })).applied).toBe(false);
    expect(writes).toHaveLength(0);
    const done = await run(name, { [param]: "500", adAccountId: "act_111", confirm: true });
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toMatch(/\/500$/);
    expect(new URLSearchParams(writes[0].body).get("status")).toBe("DELETED");
    expect(done).toMatchObject({ applied: true, action: name, verification: { confirmed: true, status: "DELETED" } });
  });

  it("refuses an object of another ad account, before any write", async () => {
    const writes = meta("999");
    const r = await run("meta_delete_campaign", { campaignId: "500", adAccountId: "act_111", confirm: true });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("The target belongs to a different ad account. Nothing was changed.");
    expect(writes).toHaveLength(0);
  });

  it("deletes an ad creative of this account with DELETE on its node, previewed first", async () => {
    const calls: { method: string; url: string; auth: string | null }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
      const url = new URL(String(input));
      calls.push({ method: init.method ?? "GET", url: url.pathname, auth: new Headers(init.headers).get("authorization") });
      if (init.method === "DELETE") return json({ success: true });
      if (url.pathname.endsWith("/act_111")) return json({ id: "act_111", currency: "USD" });
      if (url.searchParams.get("fields")?.includes("account_id")) return json({ id: "700", account_id: "111" });
      return new Response(JSON.stringify({ error: { code: 100, error_subcode: 33, message: "Unsupported get request." } }), { status: 400 });
    }));
    expect(await run("meta_delete_ad_creative", { creativeId: "700", adAccountId: "act_111" })).toMatchObject({ applied: false, change: { target: "700", irreversible: true } });
    expect(calls).toHaveLength(0);
    const done = await run("meta_delete_ad_creative", { creativeId: "700", adAccountId: "act_111", confirm: true });
    expect(done).toMatchObject({ applied: true, action: "meta_delete_ad_creative", result: { success: true }, verification: { confirmed: true, status: "DELETED" } });
    const del = calls.filter(c => c.method === "DELETE");
    expect(del).toEqual([{ method: "DELETE", url: expect.stringMatching(/\/700$/), auth: "Bearer T" }]);
    expect(calls.every(c => !c.url.includes("T"))).toBe(true);
  });

  it("refuses a creative of another ad account, and says Meta's refusal for one an ad uses, before or without any deletion", async () => {
    const writes = meta("999");
    const other = await run("meta_delete_ad_creative", { creativeId: "500", adAccountId: "act_111", confirm: true });
    expect(other.isError).toBe(true);
    expect(other.text).toContain("The target belongs to a different ad account. Nothing was changed.");
    expect(writes).toHaveLength(0);
    let deletes = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
      const url = new URL(String(input));
      if (init.method === "DELETE") { deletes++; return new Response(JSON.stringify({ error: { code: 100, message: "This creative is used by an ad and cannot be deleted." } }), { status: 400 }); }
      if (url.pathname.endsWith("/act_111")) return json({ id: "act_111", currency: "USD" });
      return json({ id: "700", account_id: "111" });
    }));
    const used = await run("meta_delete_ad_creative", { creativeId: "700", adAccountId: "act_111", confirm: true });
    expect(deletes).toBe(1);
    expect(used.isError).toBe(true);
    expect(used.text).toContain("Meta ad creative deletion");
    expect(used.text).toContain("used by an ad");
  });

  it("stays out of the Launcher and the starter list", () => {
    for (const n of ["meta_delete_campaign", "meta_delete_adset", "meta_delete_ad", "meta_delete_ad_creative"]) {
      expect(DEFERRED_META_WRITES.has(n)).toBe(true);
      expect(allowedTools("meta_ads").map(t => t.name)).not.toContain(n);
    }
  });
});

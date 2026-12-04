import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encryptToken } from "@get-mcp-ads/db/crypto";
import { pluginReturn, pluginReturnUrl, readPluginToken, safeHandoffPath } from "./chatgpt-plugin";

const KEY = "c".repeat(64);
const org = "11111111-1111-4111-8111-111111111111";
const user = "22222222-2222-4222-8222-222222222222";
const seal = (claim: Record<string, unknown>) => encryptToken(JSON.stringify(claim), KEY);

describe("ChatGPT plugin tokens", () => {
  const previous = process.env.TOKEN_ENCRYPTION_KEY;
  beforeEach(() => { process.env.TOKEN_ENCRYPTION_KEY = KEY; });
  afterEach(() => { process.env.TOKEN_ENCRYPTION_KEY = previous; });

  it("reads a fresh handoff for its own purpose only", () => {
    const now = Date.now();
    const token = seal({ v: 1, purpose: "handoff", orgId: org, userId: user, exp: now + 60_000, to: "connect", platform: "meta_ads" });
    expect(readPluginToken(token, "handoff", now)).toMatchObject({ orgId: org, userId: user, platform: "meta_ads" });
    expect(readPluginToken(token, "select-accounts", now)).toBeNull();
  });

  it("refuses partner handoffs and returns only to ChatGPT or a closed tab", () => {
    const now = Date.now();
    const claim = { v: 1, purpose: "handoff", orgId: org, userId: user, exp: now + 60_000, to: "connect", platform: "meta_ads" };
    expect(readPluginToken(seal({ ...claim, via: "reseller" }), "handoff", now)).toBeNull();
    expect(readPluginToken(seal({ ...claim, partner: "integration", redeemed: true }), "handoff", now)).toBeNull();
    expect(pluginReturn("reseller")).toBeNull();
    expect(pluginReturn("chatgpt")).toBe("chatgpt");
    expect(pluginReturn("https://evil.test")).toBeNull();
    expect(pluginReturnUrl("chatgpt", { connection: "ok" })).toBe("/chatgpt/connected?connection=ok");
  });

  it("ends a link whose tab an app opened itself on the blank page", () => {
    const now = Date.now();
    const claim = { v: 1, purpose: "handoff", orgId: org, userId: user, exp: now + 60_000, to: "connect", platform: "meta_ads" };
    expect(readPluginToken(seal({ ...claim, finish: "close" }), "handoff", now)?.finish).toBe("close");
    expect(readPluginToken(seal({ ...claim, finish: "redirect" }), "handoff", now)).toBeNull();
    expect(pluginReturn("close")).toBe("close");
    expect(pluginReturnUrl("close", { connection: "ok", platform: "meta_ads", accounts: "3" })).toBe("/oauth/done?connection=ok&platform=meta_ads&accounts=3");
  });

  it("reads a client workspace change only for that purpose, and only for two minutes", () => {
    const now = Date.now();
    const change = { action: "rename", workspaceId: org, name: "Acme EU" };
    const token = seal({ v: 1, purpose: "workspace-change", orgId: org, userId: user, exp: now + 60_000, change });
    expect(readPluginToken(token, "workspace-change", now)).toMatchObject({ change });
    expect(readPluginToken(token, "invite-member", now)).toBeNull();
    expect(readPluginToken(seal({ v: 1, purpose: "workspace-change", orgId: org, userId: user, exp: now + 10 * 60_000, change }), "workspace-change", now)).toBeNull();
  });

  it("reads a source disconnection only for that purpose, for one login named by its uuid, and only for two minutes", () => {
    const now = Date.now();
    const login = "33333333-3333-4333-8333-333333333333";
    const claim = { v: 1, purpose: "disconnect-source", orgId: org, userId: user, platform: "google_ads" };
    expect(readPluginToken(seal({ ...claim, connectionId: login, exp: now + 60_000 }), "disconnect-source", now)).toMatchObject({ platform: "google_ads", connectionId: login });
    expect(readPluginToken(seal({ ...claim, exp: now + 60_000 }), "disconnect-source", now)).not.toHaveProperty("connectionId");
    expect(readPluginToken(seal({ ...claim, exp: now + 60_000 }), "select-accounts", now)).toBeNull();
    expect(readPluginToken(seal({ ...claim, connectionId: "not-a-uuid", exp: now + 60_000 }), "disconnect-source", now)).toBeNull();
    expect(readPluginToken(seal({ ...claim, exp: now + 5 * 60_000 }), "disconnect-source", now)).toBeNull();
  });

  it("refuses expired, far-future, foreign and malformed tokens", () => {
    const now = Date.now();
    expect(readPluginToken(seal({ v: 1, purpose: "handoff", orgId: org, userId: user, exp: now - 1 }), "handoff", now)).toBeNull();
    expect(readPluginToken(seal({ v: 1, purpose: "handoff", orgId: org, userId: user, exp: now + 60 * 60_000 }), "handoff", now)).toBeNull();
    expect(readPluginToken(encryptToken(JSON.stringify({ v: 1, purpose: "handoff", orgId: org, userId: user, exp: now + 60_000 }), "d".repeat(64)), "handoff", now)).toBeNull();
    expect(readPluginToken(seal({ v: 1, purpose: "handoff", orgId: "not-a-uuid", userId: user, exp: now + 60_000 }), "handoff", now)).toBeNull();
    expect(readPluginToken("garbage", "handoff", now)).toBeNull();
    expect(readPluginToken(null, "handoff", now)).toBeNull();
  });

  it("keeps account selections to two minutes", () => {
    const now = Date.now();
    const claim = { v: 1, purpose: "select-accounts", orgId: org, userId: user, platform: "meta_ads", accountIds: ["act_1"] };
    expect(readPluginToken(seal({ ...claim, exp: now + 90_000 }), "select-accounts", now)).not.toBeNull();
    expect(readPluginToken(seal({ ...claim, exp: now + 5 * 60_000 }), "select-accounts", now)).toBeNull();
  });

  it("opens only allowed dashboard paths, never another host", () => {
    expect(safeHandoffPath("/dashboard/exports?source=google_drive")).toBe(true);
    expect(safeHandoffPath("/dashboard/exports?source=dropbox")).toBe(true);
    expect(safeHandoffPath("//evil.example/dashboard/exports")).toBe(false);
    expect(safeHandoffPath("https://evil.example/dashboard/exports")).toBe(false);
    expect(safeHandoffPath("/\\evil.example")).toBe(false);
    expect(safeHandoffPath("/dashboard/plan")).toBe(false);
    expect(safeHandoffPath("/dashboard/exportsX")).toBe(false);
    expect(safeHandoffPath("/launcher/drive?connection=a&request=b&workspace=c")).toBe(false);
    const now = Date.now();
    const good = seal({ v: 1, purpose: "handoff", to: "path", path: "/launcher/connect", orgId: org, userId: user, exp: now + 60_000 });
    expect(readPluginToken(good, "handoff", now)).toMatchObject({ to: "path", path: "/launcher/connect" });
    const bad = seal({ v: 1, purpose: "handoff", to: "path", path: "//evil.example", orgId: org, userId: user, exp: now + 60_000 });
    expect(readPluginToken(bad, "handoff", now)).toBeNull();
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const DEFAULT_WORKSPACES = [{ id: "w1", name: "Default", is_default: true, permission: "write" }];
const state = vi.hoisted(() => ({ plan: "free", role: "owner", connections: [] as unknown[], workspaces: [] as unknown[] }));
vi.mock("@/lib/auth", () => ({ auth: Object.assign(async () => ({}), { protect: async () => ({}) }) }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));
vi.mock("@/lib/mcp-oauth", () => ({
  loadClient: async (id: string) => ({ clientId: id, clientName: "Claude", redirectUris: ["https://claude.ai/api/mcp/auth_callback"] }),
  consentResource: () => "https://mcp.example.test/mcp",
  callbackUrl: () => "",
  createAuthorizationCode: async () => "",
}));
vi.mock("@/lib/workspace", () => ({
  requireWorkspace: async () => ({ orgId: "org_1", orgName: "Acme", workspaceId: "w1", userId: "u1", plan: state.plan, role: state.role }),
  listConnections: async () => state.connections,
  listClientWorkspaces: async () => state.workspaces,
}));

const meta = (status: string, accountIds: string[]) => [{ platform: "meta_ads", status, accountIds, available: [{ id: "act_1", label: "Shop" }], updatedAt: new Date(0) }];
const SHAPES = { unconnected: [], unticked: meta("active", []), unreachable: meta("expired", ["act_1"]) };
const NEW_PLATFORMS = "Reach a platform that is not connected. Connecting one takes a person, on the platform's own screen. Only the accounts chosen for it are exposed.";

async function screen(client: "claude-client", connections: unknown[], plan = "free") {
  state.connections = connections;
  state.plan = plan;
  const { default: ConsentPage } = await import("./page");
  const redirect = "https://claude.ai/api/mcp/auth_callback";
  const html = renderToStaticMarkup(createElement("div", null, await ConsentPage({
    searchParams: Promise.resolve({ client_id: client, redirect_uri: redirect, code_challenge: "a".repeat(43), state: "s", scope: "mcp", resource: "https://mcp.example.test/mcp" }),
  })));
  const text = html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
  const box = /<div class="mt-5 rounded-md border border-border bg-well[\s\S]*?<\/p><\/div>/.exec(html)?.[0] ?? "";
  return { html, text, box };
}

beforeEach(() => {
  state.role = "owner";
  state.workspaces = DEFAULT_WORKSPACES;
});

describe("the consent screen for every client", () => {
  it("never claims the grant is fixed, only that a new platform needs a person and exposes only its chosen accounts", async () => {
    for (const client of ["claude-client"] as const) {
      for (const connections of [...Object.values(SHAPES), meta("active", ["act_1"])]) {
        const { text } = await screen(client, connections, "pro");
        expect(text, client).toContain(NEW_PLATFORMS);
        expect(text, client).not.toMatch(/Both need a person|change which accounts are exposed|can never reach/);
      }
    }
  });
});

describe("the consent screen for every other client", () => {
  it("keeps the header", async () => {
    const { text } = await screen("claude-client", meta("active", ["act_1"]), "pro");
    expect(text).toContain("The grant belongs to Acme . This assistant reaches only the checked accounts in the workspaces you authorise below.");
  });

  it("still says nothing is exposed, and points to Sources", async () => {
    const { text, box } = await screen("claude-client", SHAPES.unconnected, "free");
    expect(text).toContain("Authorise Claude?");
    expect(text).toContain("Nothing is exposed yet. No advertising platform is connected here, so there is no account for this assistant to read. Tool calls will come back empty. Authorising still works, and any account ticked later under Sources becomes reachable without returning to this screen.");
    expect(box).toContain("before:rotate-45");
    expect(text).not.toContain("your conversation");
  });
});

describe("the workspace scope", () => {
  const radios = (html: string) => [...html.matchAll(/<input[^>]*name="workspace_scope"[^>]*>/g)].map(m => m[0]);

  it("offers all current and future workspaces by default, even with a single workspace today", async () => {
    const { html, text } = await screen("claude-client", meta("active", ["act_1"]), "pro");
    const [all, selected] = radios(html);
    expect(all).toContain('value="all"');
    expect(all).toContain('form="mcp-consent"');
    expect(all).toMatch(/\bchecked\b/);
    expect(selected).toContain('value="selected"');
    expect(selected).not.toMatch(/\bchecked\b/);
    expect(text).toContain("All workspaces, current and future");
    expect(text).toContain("Every workspace in Acme, including the ones created later.");
    expect(text).toContain("Default only");
    expect(text).toContain("Workspaces created later are left out.");
    expect(html).not.toContain('type="checkbox"');
    expect(html).toMatch(/<input type="hidden" name="workspace_ids" value="w1"/);
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });

  it("never promises a member more than the workspaces they have access to", async () => {
    state.role = "member";
    const { text } = await screen("claude-client", meta("active", ["act_1"]), "team");
    expect(text).toContain("Every workspace you have access to in Acme, including the ones you are added to later.");
    expect(text).not.toContain("Every workspace in Acme");
  });

  it("puts the checklist under the second option, with no required box while all is chosen", async () => {
    state.workspaces = [...DEFAULT_WORKSPACES, { id: "w2", name: "Client B", is_default: false, permission: "read" }];
    const { html, text } = await screen("claude-client", meta("active", ["act_1"]), "enterprise");
    expect(radios(html)[0]).toMatch(/\bchecked\b/);
    expect(text).toContain("Selected workspaces only");
    expect(text).toContain("Only the workspaces you check. Workspaces created later are left out.");
    const boxes = [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(m => m[0]);
    expect(boxes).toHaveLength(2);
    expect(boxes.every(b => b.includes('name="workspace_ids"') && b.includes('form="mcp-consent"'))).toBe(true);
    expect(boxes.some(b => /\brequired\b/.test(b))).toBe(false);
    expect(html).not.toMatch(/<input type="hidden" name="workspace_ids"/);
    expect(html).toContain("group-has-[input[value=all]:checked]/scope:hidden");
  });
});

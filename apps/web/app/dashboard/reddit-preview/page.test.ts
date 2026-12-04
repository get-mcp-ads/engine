import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ protect: vi.fn(), workspace: vi.fn(), user: vi.fn(), database: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { protect: mocks.protect }, currentUser: mocks.user }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/db", () => ({ db: mocks.database }));
vi.mock("@/lib/reddit/connection", () => ({ verifyRedditConnection: vi.fn() }));
vi.mock("@/lib/connections", () => ({ disconnectPlatform: vi.fn() }));
import RedditPreview from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubEnv("ADS_REDDIT_ALLOWED_ORG_IDS", "test-workspace");
  mocks.workspace.mockResolvedValue({ orgId: "enterprise", orgName: "Enterprise", role: "owner" });
  mocks.user.mockResolvedValue({ primaryEmailAddress: { emailAddress: "owner@example.com" } });
  mocks.database.mockImplementation(() => { throw new Error("Unexpected credential read"); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("explains a different browser account without a 404 or reading credentials", async () => {
  const page = await RedditPreview({ searchParams: Promise.resolve({}) });
  const html = renderToStaticMarkup(page);
  expect(html).toContain("owner@example.com");
  expect(html).toContain("Workspace: Enterprise");
  expect(html).toContain("not available for this workspace or your current role");
  expect(html).toContain("Browser profiles can be signed in to different");
  expect(html).not.toContain("/oauth/reddit_ads/start");
  expect(mocks.database).not.toHaveBeenCalled();
});

it("keeps a member out even when the workspace is enabled", async () => {
  mocks.workspace.mockResolvedValue({ orgId: "test-workspace", orgName: "Test", role: "member" });
  const html = renderToStaticMarkup(await RedditPreview({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("not available");
  expect(mocks.database).not.toHaveBeenCalled();
});

it("requires sign-in before resolving the workspace", async () => {
  mocks.protect.mockRejectedValueOnce(new Error("sign-in redirect"));
  await expect(RedditPreview({ searchParams: Promise.resolve({}) })).rejects.toThrow("sign-in redirect");
  expect(mocks.workspace).not.toHaveBeenCalled();
});

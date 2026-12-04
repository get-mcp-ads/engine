import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("./users", () => ({ findLocalUserById: vi.fn() }));

import { safeRedirect, signInUrl } from "./index";
import { inviteTokenFrom } from "./registration";

describe("redirect targets", () => {
  it("keeps same-site paths and refuses anything else", () => {
    expect(safeRedirect("/dashboard/sources?source=meta_ads")).toBe("/dashboard/sources?source=meta_ads");
    expect(safeRedirect("//evil.example")).toBe("/dashboard");
    expect(safeRedirect("/\\evil.example")).toBe("/dashboard");
    expect(safeRedirect("https://evil.example")).toBe("/dashboard");
    expect(safeRedirect(undefined)).toBe("/dashboard");
  });

  it("builds the sign-in link with the return path", () => {
    expect(signInUrl("/mcp/consent?client_id=a")).toBe("/sign-in?redirect_url=%2Fmcp%2Fconsent%3Fclient_id%3Da");
    expect(signInUrl(null)).toBe("/sign-in");
  });

  it("reads an invitation token only from an invitation path", () => {
    expect(inviteTokenFrom("/invite/abc_123")).toBe("abc_123");
    expect(inviteTokenFrom("/dashboard")).toBeNull();
    expect(inviteTokenFrom("/invite/%E0%A4%A")).toBeNull();
  });
});

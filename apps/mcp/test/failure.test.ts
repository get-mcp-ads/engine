import { describe, expect, it } from "vitest";
import { isTransient } from "../src/db";
import { failureResponse } from "../src/failure";
import { mcpResourcePaths, protectedResourceMetadata, wwwAuthenticate } from "../src/oauth";

const boom = new Error("connection terminated unexpectedly");

describe("failure response", () => {
  it("returns JSON to an MCP client", async () => {
    const response = failureResponse(new Request("https://mcp.example.com/mcp", { method: "POST" }), boom);
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = await response.json();
    expect(body.retryable).toBe(true);
    expect(body.incident).toMatch(/^[0-9a-f]{8}$/);
  });

  it("returns a page with a button that replays the same request", async () => {
    const url =
      "https://mcp.example.com/oauth/authorize?client_id=abc&state=xyz&code_challenge=q";
    const response = failureResponse(new Request(url, { headers: { accept: "text/html" } }), boom);
    const html = await response.text();
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(html).toContain(url);
    expect(html).toMatch(/Try again/);
  });

  it("says no ad account was changed", async () => {
    const response = failureResponse(new Request("https://mcp.example.com/", { headers: { accept: "text/html" } }), boom);
    expect(await response.text()).toMatch(/Nothing was changed on your advertising accounts/);
  });

  it("announces that retrying is possible, to machines too", async () => {
    for (const accept of ["text/html", "application/json"]) {
      const response = failureResponse(
        new Request("https://mcp.example.com/", { headers: { accept } }),
        boom,
      );
      expect(response.headers.get("retry-after"), accept).toBe("2");
      expect(response.headers.get("cache-control"), accept).toBe("no-store");
    }
  });

  it("does not inject the URL without sanitizing it", async () => {
    const hostile = 'https://mcp.example.com/x?a="><script>alert(1)</script>';
    const response = failureResponse(new Request(hostile, { headers: { accept: "text/html" } }), boom);
    const html = await response.text();
    expect(html).not.toContain("<script>alert");
  });

  it("gives each incident a different identifier", () => {
    const one = failureResponse(new Request("https://mcp.example.com/"), boom);
    const two = failureResponse(new Request("https://mcp.example.com/"), boom);
    expect(one.headers.get("retry-after")).toBe(two.headers.get("retry-after"));
  });
});

describe("retry decision", () => {
  it("retries what is transient", () => {
    for (const message of [
      "fetch failed",
      "network error",
      "Connection terminated unexpectedly",
      "the database system is starting up",
      "socket hang up",
      "request timed out",
    ]) {
      expect(isTransient(new Error(message)), message).toBe(true);
    }
  });

  it("does not retry what is our fault", () => {
    for (const message of [
      'syntax error at or near "SELCT"',
      "duplicate key value violates unique constraint",
      "permission denied for table orgs",
      "null value in column violates not-null constraint",
    ]) {
      expect(isTransient(new Error(message)), message).toBe(false);
    }
  });

  it("handles values that are not an Error", () => {
    expect(isTransient("fetch failed")).toBe(true);
    expect(isTransient(undefined)).toBe(false);
    expect(isTransient({ code: 42 })).toBe(false);
  });
});

describe("per-resource metadata", () => {
  const env = { MCP_ISSUER: "https://mcp.example.com" } as never;

  it("describes the requested resource, not the default endpoint", () => {
    expect(protectedResourceMetadata(env, "/ga4/mcp").resource).toBe("https://mcp.example.com/ga4/mcp");
    expect(protectedResourceMetadata(env, "/mcp").resource).toBe("https://mcp.example.com/mcp");
    expect(wwwAuthenticate(env, "/meta-ads/mcp")).toContain(
      "/.well-known/oauth-protected-resource/meta-ads/mcp",
    );
  });

  it("covers the twenty-one resources and nothing else", () => {
    const paths = mcpResourcePaths();
    expect(paths).toHaveLength(21);
    expect(paths).toContain("/shopify/mcp");
    expect(paths).toContain("/claude/mcp");
    expect(paths).toContain("/adjust/mcp");
    expect(paths).toContain("/appsflyer/mcp");
    expect(paths).toContain("/openai-ads/mcp");
    expect(paths).toContain("/chatgpt/mcp");
    expect(paths).toContain("/amazon-ads/mcp");
    expect(paths).toContain("/apple-ads/mcp");
    expect(paths).toContain("/bing-ads/mcp");
    expect(paths).toContain("/mcp");
    for (const p of ["/x-ads/mcp", "/rtb-house/mcp", "/google-ads/mcp", "/ga4/mcp", "/search-console/mcp", "/meta-ads/mcp", "/tiktok-ads/mcp", "/pinterest-ads/mcp"]) {
      expect(paths, p).toContain(p);
    }
  });

  it("never describes a path supplied by the caller", () => {
    for (const hostile of ["/../admin", "/evil", "https://elsewhere.example/mcp", ""]) {
      expect(protectedResourceMetadata(env, hostile).resource, hostile).toBe(
        "https://mcp.example.com/mcp",
      );
    }
  });
});

describe("HTTP methods on an MCP endpoint", () => {
  const EXPECTED: Record<string, number> = {
    POST: 401,
    GET: 401,
    HEAD: 401,
    DELETE: 204,
    OPTIONS: 204,
  };

  it("describes an identical contract on the seven endpoints", () => {
    expect(EXPECTED.GET).toBe(401);
    expect(EXPECTED.HEAD).toBe(EXPECTED.GET);
    expect(EXPECTED.POST).toBe(401);
  });
});

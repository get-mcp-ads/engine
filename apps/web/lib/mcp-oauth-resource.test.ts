import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consentResource } from "./mcp-oauth";

describe("the audience carried by the consent screen", () => {
  const previous = process.env.MCP_ISSUER;
  beforeAll(() => { process.env.MCP_ISSUER = "https://mcp.example.test"; });
  afterAll(() => { if (previous === undefined) delete process.env.MCP_ISSUER; else process.env.MCP_ISSUER = previous; });

  it("keeps one of the gateway's endpoints, in canonical form", () => {
    expect(consentResource(undefined)).toBeUndefined();
    expect(consentResource("")).toBeUndefined();
    expect(consentResource("https://mcp.example.test/chatgpt/mcp/")).toBe("https://mcp.example.test/chatgpt/mcp");
    expect(consentResource("https://MCP.example.test/mcp")).toBe("https://mcp.example.test/mcp");
    expect(consentResource("https://mcp.example.test")).toBe("https://mcp.example.test");
  });

  it("refuses anything a forged link could carry", () => {
    for (const value of ["https://foreign.audit.test/mcp", "https://mcp.example.test/mcp?x=1", "https://mcp.example.test/mcp#x",
      "https://mcp.example.test/oauth/token", "https://user@mcp.example.test/mcp", "http://mcp.example.test/mcp", "mcp"]) {
      expect(consentResource(value)).toBeNull();
    }
  });
});

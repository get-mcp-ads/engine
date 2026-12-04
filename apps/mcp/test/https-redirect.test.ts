import { describe, expect, it } from "vitest";
import worker, { httpsRedirect } from "../src/index";
import type { Env } from "../src/types";

const env = { MCP_PUBLIC_URL: "https://mcp.example.com/mcp", MCP_ISSUER: "https://mcp.example.com" } as Env;

describe("plain HTTP on the configured host", () => {
  it("sends the MCP endpoint to HTTPS before reading anything, method kept", async () => {
    const response = await worker.fetch(
      new Request("http://mcp.example.com/mcp?x=1", { method: "POST", headers: { authorization: "Bearer gma_secret", "content-type": "application/json" }, body: "{}" }),
      env,
    );
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://mcp.example.com/mcp?x=1");
    expect(await response.text()).toBe("");
  });

  it("redirects even during maintenance", async () => {
    const response = await worker.fetch(new Request("http://mcp.example.com:80/"), { ...env, GMA_RELEASE_MAINTENANCE: "1" } as Env);
    expect(response.headers.get("location")).toBe("https://mcp.example.com/");
  });

  it("leaves HTTPS, local development, other hosts and unconfigured deployments alone", () => {
    expect(httpsRedirect(new Request("https://mcp.example.com/mcp"), env)).toBeNull();
    expect(httpsRedirect(new Request("http://localhost:8787/mcp"), env)).toBeNull();
    expect(httpsRedirect(new Request("http://127.0.0.1:8787/mcp"), env)).toBeNull();
    expect(httpsRedirect(new Request("http://evil.example.com/mcp"), env)).toBeNull();
    expect(httpsRedirect(new Request("http://mcp.example.com/mcp"))).toBeNull();
  });
});

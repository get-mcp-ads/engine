import { expect, it } from "vitest";
import worker from "../src/index";

it("lets resource-capable clients discover an empty template catalogue", async () => {
  const response = await worker.fetch(new Request("https://mcp.example/meta-ads/mcp", {
    method: "POST",
    headers: { authorization: "Bearer fixture", "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "resources/templates/list" }),
  }), { MCP_DEV_TOKEN: "fixture", ENVIRONMENT: "test" });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 2, result: { resourceTemplates: [] } });
});

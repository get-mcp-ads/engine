import { describe, expect, it } from "vitest";
import { allTools, platformOf, toolDescriptor } from "../src/registry";

describe("one tool's descriptor", () => {
  it("is the catalogue's own entry for every tool", () => {
    const tools = allTools();
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
    for (const tool of tools) {
      expect(platformOf(tool.name)).toBe(tool.platform);
      expect(toolDescriptor(tool.name)).toBe(tool);
    }
  });
  it("is absent for gateway tools and unknown names", () => {
    for (const name of ["list_accounts", "run_tool", "get_capabilities", "meta_does_not_exist", ""]) expect(toolDescriptor(name)).toBeUndefined();
  });
  it("computes the input schema once, on first read", () => {
    const tool = toolDescriptor("meta_get_insights")!;
    expect(tool.inputSchema).toBe(tool.inputSchema);
    expect(tool.inputSchema).toMatchObject({ type: "object" });
    expect(JSON.parse(JSON.stringify(tool)).inputSchema).toEqual(tool.inputSchema);
  });
});

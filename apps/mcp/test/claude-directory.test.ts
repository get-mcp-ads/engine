import { describe, expect, it } from "vitest";
import { ALERT_TOOLS } from "../src/alert-tools";
import { callTool, gatewayCatalogue, listTools } from "../src/gateway";
import { DIRECTORY_HIDDEN_TOOLS, directoryInstructions, directoryViolation, forClaudeDirectory, toolNames } from "../src/directory-policy";
import { mcpResourcePaths } from "../src/oauth";
import { serverInstructions } from "../src/index";

const account = { orgId: "o", plan: "enterprise" } as never;
const names = toolNames([...gatewayCatalogue(), ...ALERT_TOOLS].map((t) => t.name));
const directory = { directory: true };

function descriptions(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => descriptions(v, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "description" && typeof v === "string") out.push(v);
      else descriptions(v, out);
    }
  }
  return out;
}

describe("Claude directory endpoint", { timeout: 60_000 }, () => {
  it("is a protected resource of its own", () => {
    expect(mcpResourcePaths()).toContain("/claude/mcp");
  });

  it("describes every tool of the catalogue without naming another tool or addressing the assistant", () => {
    const faults: string[] = [];
    for (const tool of gatewayCatalogue()) {
      if (DIRECTORY_HIDDEN_TOOLS.has(tool.name)) continue;
      const shown = forClaudeDirectory(tool, names);
      expect(shown.description.length, tool.name).toBeGreaterThan(20);
      for (const text of [shown.description, ...descriptions(shown.inputSchema)]) {
        const fault = directoryViolation(text, tool.name, names);
        if (fault) faults.push(`${tool.name}: ${fault}`);
      }
    }
    expect(faults).toEqual([]);
  });

  it("lists the same tools as /mcp without skills, with directory descriptions", async () => {
    const shared = await listTools(null, account);
    const listed = await listTools(null, account, undefined, {}, directory);
    expect(listed.map((t) => t.name)).toEqual(shared.map((t) => t.name).filter((n) => !DIRECTORY_HIDDEN_TOOLS.has(n)));
    for (const tool of listed) {
      for (const text of [String(tool.description), ...descriptions(tool.inputSchema)]) expect(directoryViolation(text, tool.name, names), tool.name).toBeNull();
    }
  });

  it("leaves /mcp unchanged", async () => {
    const shared = await listTools(null, account);
    const original = gatewayCatalogue().find((t) => t.name === "list_accounts")!;
    expect(shared.find((t) => t.name === "list_accounts")?.description).toBe(original.description);
    expect(shared.some((t) => t.name === "get_skill")).toBe(true);
  });

  it("searches and describes the catalogue with the same descriptions, skills left out", async () => {
    const found = await callTool("search_tools", {}, account, null, {}, undefined, { ui: false }, directory);
    const text = (found as { content: { text: string }[] }).content[0].text;
    const tools = JSON.parse(text).tools as { name: string; description: string }[];
    expect(tools.some((t) => DIRECTORY_HIDDEN_TOOLS.has(t.name))).toBe(false);
    for (const t of tools) expect(directoryViolation(t.description, t.name, names), t.name).toBeNull();
    const described = await callTool("describe_tool", { name: "remember" }, account, null, {}, undefined, { ui: false }, directory);
    const one = JSON.parse((described as { content: { text: string }[] }).content[0].text);
    expect(directoryViolation(one.description, "remember", names)).toBeNull();
    for (const d of descriptions(one.inputSchema)) expect(directoryViolation(d, "remember", names)).toBeNull();
  });

  it("refuses the skills, directly and through run_tool", async () => {
    for (const call of [callTool("get_skill", { slug: "x" }, account, null, {}, undefined, { ui: false }, directory),
      callTool("run_tool", { name: "search_skills", arguments: {} }, account, null, {}, undefined, { ui: false }, directory)]) {
      const r = (await call) as { isError?: boolean; content: { text: string }[] };
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toContain("Unknown tool");
    }
  });

  it("keeps the client memory to explicit requests, without skills, in the endpoint's instructions", async () => {
    const owner = { orgId: "o", plan: "enterprise", partner: null } as never;
    const shared = await serverInstructions(null as never, owner, true, false, false);
    const listed = await serverInstructions(null as never, owner, true, false, true);
    expect(shared).toContain("When the person states a durable fact about the client, save it with remember");
    expect(listed).not.toContain("When the person states a durable fact");
    expect(listed).toContain("only when the person explicitly asks to keep it");
    expect(/\bskills?\b/i.test(listed)).toBe(false);
  });

  it("drops the skills from the server instructions", () => {
    expect(directoryInstructions("Use list_accounts first. Search skills with search_skills. Writes need a preview.")).toBe("Use list_accounts first. Writes need a preview.");
  });
});

describe("media plan document guide", () => {
  it("shows the utm shape, never NaN", () => {
    const tool = gatewayCatalogue().find((t) => t.name === "import_media_plan")!;
    const text = JSON.stringify(tool.inputSchema);
    expect(text).toContain("utm?:{mode?:static|dynamic");
    expect(text).not.toContain("NaN");
  });
});

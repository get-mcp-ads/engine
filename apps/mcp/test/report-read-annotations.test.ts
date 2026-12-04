import { describe, expect, it } from "vitest";
import { REPORT_READS, listTools } from "../src/gateway";

const account = { orgId: "o", plan: "enterprise" } as never;
type Listed = Awaited<ReturnType<typeof listTools>>;
const annotations = (tools: Listed, name: string) =>
  (tools.find((t) => t.name === name) as { annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } } | undefined)?.annotations;

describe("creative report reads", () => {
  it("are listed as reads on /mcp and the Claude directory, so hosts do not ask for confirmation", async () => {
    for (const context of [undefined, { directory: true }]) {
      const tools = await listTools(null, account, undefined, {}, context);
      for (const name of REPORT_READS) {
        if (!tools.some((t) => t.name === name)) continue;
        expect(annotations(tools, name), name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      }
      expect(annotations(tools, "get_creative_performance")?.readOnlyHint).toBe(true);
    }
  });

  it("keep the side effect declared to OpenAI on the ChatGPT plugin catalogue", async () => {
    const tools = await listTools(null, account, undefined, {}, { catalog: "complete" });
    for (const name of REPORT_READS) {
      if (!tools.some((t) => t.name === name)) continue;
      expect(annotations(tools, name), name).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    }
  });

});

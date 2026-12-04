import { describe, it, expect } from "vitest";
import { SHEET_APP_HTML } from "./sheet-app-markup";
import { SHEET_TOOLS } from "./sheet-tools";
import { sheetAppContents, sheetAppUri } from "./sheet-app";
describe("Sheets MCP App", () => {
  it("ships executable JavaScript and no embedded credentials or network access", () => {
    const script = SHEET_APP_HTML.match(/<script>([\s\S]*)<\/script>/)![1];
    expect(() => new Function(script)).not.toThrow();
    expect(script).not.toMatch(
      /\bfetch\(|localStorage|sessionStorage|access_token|refresh_token/,
    );
    expect(sheetAppContents().contents[0]._meta.ui.csp.connectDomains).toEqual(
      [],
    );
  });
  it("keeps the card's house rules and its host contract", () => {
    expect(SHEET_APP_HTML).not.toMatch(/[\u2013\u2014]/);
    expect(SHEET_APP_HTML).not.toMatch(/light-dark\(/);
    expect(SHEET_APP_HTML).toContain("ui/notifications/tool-cancelled");
    expect(SHEET_APP_HTML).toContain("ui/update-model-context");
    expect(SHEET_APP_HTML).toContain("last_action");
    expect(SHEET_APP_HTML).not.toMatch(/with these arguments/);
  });
  it("exposes the same validated configuration through tools and a versioned resource", () => {
    expect(SHEET_TOOLS).toHaveLength(7);
    expect(
      SHEET_TOOLS.find((t) => t.name === "start_sheet_export")?.inputSchema,
    ).toHaveProperty("properties.confirm");
    expect(sheetAppUri()).toMatch(/^ui:\/\/getmcpads\/sheet-export\//);
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = readFileSync(join(__dirname, "account-picker.tsx"), "utf8");

describe("unreadable hierarchy", () => {
  it("renders the reason instead of leaving it in the type", () => {
    expect(SOURCE).toContain("childrenUnavailable");
    expect(SOURCE).toContain("{reason}");
  });

  it("keeps the raw message under a disclosure", () => {
    expect(SOURCE).toMatch(/<details[\s\S]*?\{reason\}[\s\S]*?<\/details>/);
  });

  it("keeps the disclosure out of the checkbox label", () => {
    expect(SOURCE.indexOf("</label>")).toBeLessThan(SOURCE.indexOf("<ChildrenUnavailable"));
  });

  it("stays quiet on an account known to manage nothing", () => {
    expect(SOURCE).toContain("account.manager === false");
  });

  it("states the status before the error", () => {
    expect(SOURCE).toContain("Works on its own. What sits under it could not be listed.");
  });
});

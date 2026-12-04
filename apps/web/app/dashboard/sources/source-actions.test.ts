import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const COMPONENT = readFileSync(join(__dirname, "source-actions.tsx"), "utf8");
const ACTIONS = readFileSync(join(__dirname, "..", "actions.ts"), "utf8");

describe("disconnecting a source", () => {
  it("returns a result instead of throwing", () => {
    expect(ACTIONS).toContain("DisconnectState");
    expect(ACTIONS).toMatch(/return \{ ok: false, error: "Your role cannot disconnect a platform\." \}/);
    expect(ACTIONS).not.toMatch(/throw new Error\("Your role cannot disconnect a platform\."\)/);
  });

  it("keeps the signature useActionState expects", () => {
    expect(ACTIONS).toMatch(/disconnectAction\(\s*_previous: DisconnectState,\s*formData: FormData,?\s*\)/);
  });

  it("closes the dialog when disconnecting succeeded", () => {
    expect(COMPONENT).toMatch(/state\?\.ok !== true/);
    expect(COMPONENT).toMatch(/<Dialog open=\{showing\}/);
  });

  it("says what happened, either way", () => {
    expect(COMPONENT).toContain("toast.success");
    expect(COMPONENT).toContain("toast.error");
  });

  it("prevents a second submission while sending", () => {
    expect(COMPONENT).toMatch(/disabled=\{disconnecting\}/);
    expect(COMPONENT).toContain("Disconnecting");
  });

  it("refreshes the page, otherwise the row keeps its old state", () => {
    expect(COMPONENT).toContain("router.refresh()");
  });
});

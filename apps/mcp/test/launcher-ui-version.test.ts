import { afterEach, describe, expect, it, vi } from "vitest";

const versions = vi.hoisted(() => ({ picker: "picker-v1", launcher: "launcher-v1" }));
vi.mock("../src/gateway", () => ({ gatewayCatalogue: () => [] }));
vi.mock("../src/launcher/source-app", () => ({
  SOURCE_APP_RESOURCE: { get uri() { return versions.picker; } },
}));
vi.mock("../src/launcher/app", () => ({ launcherAppUri: () => versions.launcher }));

async function deploymentVersion() {
  vi.resetModules();
  return (await import("../src/tools-version")).computeCatalogueVersion();
}
afterEach(() => { versions.picker = "picker-v1"; versions.launcher = "launcher-v1"; });

describe("UI-only deployment discovery", () => {
  it.each(["picker", "launcher"] as const)("invalidates discovery when only the %s HTML changes", async (component) => {
    const before = await deploymentVersion();
    expect(await deploymentVersion()).toBe(before);
    versions[component] += "-updated";
    expect(await deploymentVersion()).not.toBe(before);
  });
});

import { describe, expect, it } from "vitest";
import { AGENCY_BRAND_TOOL, agencyBrand, logoFile } from "../src/agency-brand";
import { gatewayCatalogue } from "../src/gateway";
import { featureFor } from "../src/tool-access";
import { DIRECTORY_DESCRIPTIONS } from "../src/directory-descriptions";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("the agency's saved brand for decks and boards", () => {
  it("hands the logo over as a file: its type, size, bytes and a name", () => {
    expect(logoFile(`data:image/png;base64,${PNG}`, "Atelier Nord")).toEqual({ mime: "image/png", bytes: 70, base64: PNG, filename: "atelier-nord-logo.png" });
    expect(logoFile("https://example.com/logo.png", "A")).toBeNull();
    expect(logoFile(null, "A")).toBeNull();
  });

  it("says where a brand is set when none is saved", async () => {
    const account = { orgId: "11111111-1111-4111-8111-111111111111", clerkUserId: "u", plan: "team", orgCreatedAt: "2026-01-01", dev: true } as any;
    const out = await agencyBrand(null, account, {} as any);
    expect(out.brand).toBeNull();
    expect(out.setAt).toContain("/dashboard");
  });

  it("sits in the catalogue as a discoverable read, open on every plan", () => {
    const tool = gatewayCatalogue().find((t) => t.name === AGENCY_BRAND_TOOL)!;
    expect(tool.write).toBe(false);
    expect(featureFor(AGENCY_BRAND_TOOL)).toBeNull();
    expect(DIRECTORY_DESCRIPTIONS[AGENCY_BRAND_TOOL]).toMatch(/^Returns the agency's brand/);
  });
});

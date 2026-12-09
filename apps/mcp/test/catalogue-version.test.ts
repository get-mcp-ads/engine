import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { computeCatalogueVersion } from "../src/tools-version";

const file = resolve(__dirname, "../src/generated/catalogue-version.json");

describe("the deployed catalogue version", () => {
  it("is the fingerprint of the catalogue in this tree", () => {
    const actual = computeCatalogueVersion();
    if (process.env.GMA_WRITE_CATALOGUE_VERSION === "1") writeFileSync(file, `${JSON.stringify({ version: actual })}\n`);
    const stored = JSON.parse(readFileSync(file, "utf8")) as { version: string };
    expect(stored.version, "Run GMA_WRITE_CATALOGUE_VERSION=1 npx vitest run test/catalogue-version.test.ts in apps/mcp and commit the file.").toBe(actual);
  });
});

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const src = join(__dirname, "../src");
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
});

describe("Worker weight", () => {
  it("keeps closing script tags out of String.raw templates, which the bundler would ship twice", () => {
    const offenders = files(src).filter((path) => {
      const text = readFileSync(path, "utf8");
      return text.includes("String.raw`") && text.includes("</script");
    });
    expect(offenders.map((path) => relative(src, path))).toEqual([]);
  });
});

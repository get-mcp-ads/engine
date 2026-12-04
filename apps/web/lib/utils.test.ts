import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cn } from "./utils";

const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
const steps = [...css.matchAll(/^\s*--text-([a-z]+):/gm)].map((m) => `text-${m[1]}`);

describe("cn and the application type scale", () => {
  it("finds the scale in globals.css", () => {
    expect(steps).toEqual(expect.arrayContaining(["text-fig", "text-lede", "text-body", "text-note", "text-micro"]));
  });

  it.each(steps)("keeps %s next to a text colour", (step) => {
    expect(cn(`${step} flex text-muted-foreground`).split(" ")).toContain(step);
    expect(cn("text-muted-foreground", step).split(" ")).toEqual(["text-muted-foreground", step]);
  });

  it("still lets a later size replace an earlier one", () => {
    expect(cn("text-sm", "text-note")).toBe("text-note");
    expect(cn("text-body", "text-micro")).toBe("text-micro");
  });
});

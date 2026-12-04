import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NO_REDIRECT, refuseRedirect } from "../src/redirects";

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (path.endsWith(".ts")) out.push(path);
  }
  return out;
}

describe("redirects", () => {
  it("never uses a value the runtime rejects", () => {
    const offenders: string[] = [];
    const files = [...sourceFiles(join(__dirname, "..", "src")), ...sourceFiles(join(__dirname, "..", "..", "..", "packages", "db", "src"))];
    for (const file of files) {
      if (file.endsWith("redirects.ts")) continue;
      const text = readFileSync(file, "utf8");
      for (const [i, line] of text.split("\n").entries()) {
        if (/redirect:\s*["'](?!follow|manual)/.test(line)) {
          offenders.push(`${file.split("/src/")[1]}:${i + 1}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never follows a redirect, which was the original intent", () => {
    expect(NO_REDIRECT).toBe("manual");
  });

  it("rejects a 3xx and names its destination", () => {
    const moved = new Response(null, { status: 302, headers: { location: "https://elsewhere.example/login" } });
    expect(() => refuseRedirect(moved, "TikTok Business API")).toThrow(/302 redirecting to https:\/\/elsewhere.example\/login/);
    expect(() => refuseRedirect(moved, "TikTok Business API")).toThrow(/authorisation header would travel/);
  });

  it("lets everything else through, success or error", () => {
    for (const status of [200, 204, 400, 401, 429, 500]) {
      expect(() => refuseRedirect(new Response(null, { status }), "x")).not.toThrow();
    }
  });
});

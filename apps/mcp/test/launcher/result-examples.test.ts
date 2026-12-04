import { describe, expect, it } from "vitest";
import { callTool } from "../../src/gateway";
import { allowedTools, launcherOptions, pointer } from "../../src/launcher/policy";
import { recipes } from "../../src/launcher/recipes";
import { RESULT_EXAMPLES, RESULT_GAPS } from "../../src/launcher/result-examples";
import type { Target } from "../../src/launcher/schema";
import type { BoundAccount } from "../../src/types";

const PLATFORMS = ["meta_ads", "tiktok_ads", "google_ads", "pinterest_ads", "snapchat_ads", "linkedin_ads", "reddit_ads", "bing_ads", "x_ads"] as const;
const creation = (platform: Target["platform"]) => allowedTools(platform).filter(t => t.write && !/_(update|rename|activate|pause)_/.test(t.name)).map(t => t.name);
const platformOf = (tool: string) => PLATFORMS.find(p => allowedTools(p).some(t => t.name === tool));

describe("Launcher result examples", () => {
  it("cover every creation tool of the Launcher recipes, or say why not", () => {
    const missing = PLATFORMS.flatMap(creation).filter(name => !RESULT_EXAMPLES[name] && !Object.hasOwn(RESULT_GAPS, name));
    expect(missing).toEqual([]);
    for (const name of Object.keys(RESULT_GAPS)) expect(RESULT_EXAMPLES[name], name).toBeUndefined();
  });

  it("only describe tools of the Launcher surface", () => {
    for (const name of [...Object.keys(RESULT_EXAMPLES), ...Object.keys(RESULT_GAPS)]) expect(platformOf(name), name).toBeDefined();
  });

  it.each(Object.entries(RESULT_EXAMPLES))("%s: every bound path and ready condition resolves in its example", (name, example) => {
    expect(example.source.length, name).toBeGreaterThan(10);
    for (const path of Object.keys(example.bind ?? {})) {
      const value = pointer(example.result, path);
      expect(typeof value === "string" || typeof value === "number", `${name} ${path}`).toBe(true);
    }
    const write = allowedTools(platformOf(name)!).find(t => t.name === name)!.write;
    if (write) expect(example.ready, name).toBeUndefined();
    else expect(pointer(example.result, example.ready!.path), name).toBe(example.ready!.equals);
    for (const source of Object.values(example.inputs ?? {}))
      for (const [, tool, path] of source.matchAll(/([a-z][a-z0-9_]+)#(\/[^\s,;()]+)/g))
        if (RESULT_EXAMPLES[tool]) expect(() => pointer(RESULT_EXAMPLES[tool].result, path), `${name} <- ${tool}#${path}`).not.toThrow();
  });

  it("match the readiness checks plan validation requires", () => {
    expect(RESULT_EXAMPLES.meta_get_uploaded_video.ready).toEqual({ path: "/ready", equals: true });
    expect(RESULT_EXAMPLES.tiktok_get_uploaded_video.ready).toEqual({ path: "/ready", equals: true });
    expect(RESULT_EXAMPLES.google_ads_get_video_upload.ready).toEqual({ path: "/state", equals: "PROCESSED" });
    expect(RESULT_EXAMPLES.x_ads_get_media_upload_status.ready).toEqual({ path: "/ready", equals: true });
    expect(RESULT_EXAMPLES.snapchat_get_media_status.ready).toEqual({ path: "/ready", equals: true });
    expect(pointer(RESULT_EXAMPLES.x_ads_upload_media.result, "/data/id")).toBe("123");
    for (const tool of ["snapchat_upload_media", "snapchat_finalize_media_upload"]) expect(typeof pointer(RESULT_EXAMPLES[tool].result, "/mediaId")).toBe("string");
    for (const tool of ["snapchat_upload_frozen_image", "snapchat_finalize_frozen_upload"]) expect(typeof pointer(RESULT_EXAMPLES[tool].result, "/result/mediaId")).toBe("string");
  });

  it("agree with the paths the recipes state", () => {
    const ARGUMENT_PATHS = new Set(["/spec/top_snap_media_id"]);
    const stray: string[] = [];
    for (const platform of PLATFORMS) {
      const examples = Object.entries(RESULT_EXAMPLES).filter(([name]) => platformOf(name) === platform).map(([, e]) => e.result);
      for (const [path] of recipes[platform].sequence.matchAll(/(?<![\w.#>])\/[A-Za-z][\w*]*(?:\/[\w*]+)*/g))
        if (!ARGUMENT_PATHS.has(path) && !examples.some(result => { try { pointer(result, path); return true; } catch { return false; } })
          && !Object.values(RESULT_GAPS).some(note => note.includes(path))) stray.push(`${platform} ${path}`);
    }
    expect(stray.join("; ")).toBe("");
  });

  it("are served by get_launcher_options and describe_tool", async () => {
    const env = { ADS_BING_MCP_ENABLED: "true", ADS_REDDIT_MCP_ENABLED: "true" };
    const account: BoundAccount = { orgId: "org_test", clerkUserId: "user_test", plan: "enterprise", dev: true, orgCreatedAt: "2026-01-01" };
    for (const name of ["meta_create_campaign", "reddit_get_post_job", "linkedin_get_media", "bing_upload_image"]) {
      const options = launcherOptions({}, undefined, platformOf(name), name) as Record<string, any>;
      expect(options.resultExample, name).toBeDefined();
      expect(options.references).toContain("wrapper included");
      const described = JSON.parse((await callTool("describe_tool", { name }, account, null, env)).content[0].text as string);
      expect(described.resultExample, name).toEqual(options.resultExample);
    }
    expect(JSON.parse((await callTool("describe_tool", { name: "reddit_get_post_job" }, account, null, env)).content[0].text as string).resultExample.ready).toEqual({ path: "/status", equals: "SUCCESS" });
    expect((launcherOptions({}, undefined, "tiktok_ads", "tiktok_get_carousel_music") as Record<string, unknown>).resultExample).toBeUndefined();
  });
});

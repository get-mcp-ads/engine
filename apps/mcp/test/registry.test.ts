import { describe, expect, it } from "vitest";
import { CREATIVE_TOOLS } from "../src/creatives";
import { CORE_TOOLS } from "../src/gateway";
import { PLATFORM_SPECS, allTools, collect, resourcesOf, writeToolNames } from "../src/registry";

const CONFIG = {
  clientId: "x", clientSecret: "x", refreshToken: "x", accessToken: "x",
  developerToken: "x", loginCustomerId: "x", advertiserId: "x", appId: "x",
  appSecret: "x", accessTokenSecret: "x", logLevel: "error",
  environment: "sandbox", identityProvider: "Google", allowedAccounts: {},
  allowedAppTokens: [], allowedAppIds: [],
} as const;

const PLATFORMS = Object.keys(PLATFORM_SPECS) as (keyof typeof PLATFORM_SPECS)[];

const EXPECTED: Record<string, number> = {
  adjust: 5,
  appsflyer: 13,
  shopify: 16,
  openai_ads: 64,
  amazon_ads: 107,
  apple_ads: 19,
  rtb_house: 7, x_ads: 56,
  search_console: 18, ga4: 27, google_ads: 60,
  meta_ads: 112, tiktok_ads: 82, pinterest_ads: 64, snapchat_ads: 53, reddit_ads: 57,

  bing_ads: 51, linkedin_ads: 31,
};

describe("registry", () => {
  it("registers the expected number of tools per source", () => {
    for (const platform of PLATFORMS) {
      expect(collect(platform, CONFIG).length, platform).toBe(EXPECTED[platform]);
    }
  });

  it("prefixes every tool with its source prefix", () => {
    for (const platform of PLATFORMS) {
      const { prefix } = PLATFORM_SPECS[platform];
      for (const tool of collect(platform, CONFIG)) {
        expect(tool.name.startsWith(prefix), `${tool.name} under ${platform}`).toBe(true);
      }
    }
  });

  it("gives every tool a non-empty description", () => {
    for (const platform of PLATFORMS) {
      for (const tool of collect(platform, CONFIG)) {
        expect(tool.description?.length ?? 0, tool.name).toBeGreaterThan(20);
      }
    }
  });

  it("has no duplicate name across all sources", () => {
    const all = PLATFORMS.flatMap((p) => collect(p, CONFIG).map((t) => t.name));
    expect(all.length).toBe(new Set(all).size);
  });

  it("announces core tools that actually exist", () => {
    for (const platform of PLATFORMS) {
      const registered = new Set(collect(platform, CONFIG).map((t) => t.name));
      for (const name of CORE_TOOLS[platform]) {
        expect(registered.has(name), `${name} announced but missing from ${platform}`).toBe(true);
      }
      const creative = CORE_TOOLS[platform].filter((name) => name in CREATIVE_TOOLS);
      expect(CORE_TOOLS[platform].length, platform).toBe(platform === "amazon_ads" ? 0 : ["x_ads", "apple_ads", "adjust", "appsflyer", "openai_ads", "shopify"].includes(platform) ? 1 : platform === "rtb_house" ? 2 : 5 + creative.length + (platform === "tiktok_ads" ? 2 : 0));
      expect(creative.length, platform).toBeLessThanOrEqual(platform === "meta_ads" || platform === "google_ads" ? 3 : 2);
    }
  });

  it("classifies as writes exactly what registerWrites registers", () => {
    const flagged = allTools().filter((t) => t.write).map((t) => t.name).sort();
    const actual = PLATFORMS.flatMap((p) => writeToolNames(p)).sort();
    expect(flagged).toEqual(actual);
  });

  it("classifies no read as a write", () => {
    const reads = allTools().filter((t) => !t.write);
    for (const tool of reads) {
      expect(tool.description.toLowerCase()).not.toContain("previews by default");
    }
  });
});

describe("input schemas", () => {
  it("gives optional parameters a simple type", () => {
    const composites: string[] = [];
    for (const tool of allTools()) {
      const properties = (tool.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
      for (const [name, schema] of Object.entries(properties)) {
        if (Array.isArray(schema.anyOf) && schema.anyOf.some((v) => v && typeof v === "object" && "not" in (v as object))) {
          composites.push(`${tool.name}.${name}`);
        }
      }
    }
    expect(composites).toEqual([]);
  });

  it("keeps the description and requiredness of an unwrapped parameter", () => {
    const tool = allTools().find((t) => t.name === "google_ads_update_campaign_budget");
    const properties = tool?.inputSchema.properties as Record<string, Record<string, unknown>>;
    expect(properties.confirm.type).toBe("boolean");
    expect(String(properties.confirm.description)).toContain("previews");
    expect(properties.loginCustomerId.type).toBe("string");
    expect(tool?.inputSchema.required).toContain("customerId");
    expect(tool?.inputSchema.required).not.toContain("confirm");
  });
});

describe("write parameters", () => {
  it("describes every parameter of a tool that changes something", () => {
    const nude: string[] = [];
    const writes = new Set(PLATFORMS.flatMap((p) => writeToolNames(p)));
    for (const tool of allTools()) {
      if (!writes.has(tool.name)) continue;
      const properties = (tool.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
      for (const [name, schema] of Object.entries(properties)) {
        if (!schema.description) nude.push(`${tool.name}.${name}`);
      }
    }
    expect(nude).toEqual([]);
  });
});

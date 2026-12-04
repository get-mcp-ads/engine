import { DEFERRED_APPLE_WRITES } from "../src/sources/apple_ads/tools";
import { DEFERRED_RENAMES } from "../src/rename";
import { PINTEREST_EXTENDED_WRITES } from "../src/pinterest-writes";

import { DEFERRED_X_ADS_WRITES } from "../src/sources/x_ads/tools";
import { GOOGLE_EXTENDED_WRITES } from "../src/google-ads-writes";
import { TIKTOK_EXTENDED_WRITES } from "../src/tiktok-writes";
import { DEFERRED_META_WRITES } from "../src/meta-writes";
import { describe, expect, it } from "vitest";
import { CORE_TOOLS } from "../src/gateway";
import { PLATFORM_SPECS, UNANNOUNCED_PLATFORMS, allTools, writeToolNames } from "../src/registry";

type Key = keyof typeof PLATFORM_SPECS;

function announced(connected: Key[], writesAllowed: boolean) {
  const writes = new Set(connected.flatMap((p) => writeToolNames(p)));
  return allTools()
    .filter((t) => connected.includes(t.platform))
    .filter((t) => !["reddit_ads", "bing_ads"].includes(t.platform))
    .filter((t) => !UNANNOUNCED_PLATFORMS.has(t.platform))
    .filter((t) => (writesAllowed ? true : !t.write))
    .filter((t) => (writes.has(t.name) && !t.name.startsWith("openai_ads_") && !t.name.startsWith("amazon_ads_") && !t.name.startsWith("linkedin_") && !t.name.startsWith("snapchat_") && !t.name.startsWith("reddit_") && !t.name.startsWith("shopify_") && !DEFERRED_APPLE_WRITES.has(t.name) && !DEFERRED_RENAMES.has(t.name) && !DEFERRED_X_ADS_WRITES.has(t.name) && !DEFERRED_META_WRITES.has(t.name) && !PINTEREST_EXTENDED_WRITES.has(t.name) && !GOOGLE_EXTENDED_WRITES.has(t.name) && !TIKTOK_EXTENDED_WRITES.includes(t.name)) || CORE_TOOLS[t.platform].includes(t.name));
}

function payloadBytes(tools: ReturnType<typeof announced>): number {
  return JSON.stringify(
    tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations, outputSchema: t.outputSchema })),
  ).length;
}

const THREE: Key[] = ["google_ads", "meta_ads", "ga4"];

describe("announced surface", () => {
  it("stays short on a free plan", () => {
    const tools = announced(THREE, false);
    expect(tools.length).toBe(21);
    expect(tools.every((t) => !t.write)).toBe(true);
  });

  it("stays manageable on a paid plan", () => {
    const tools = announced(THREE, true);
    expect(tools.length).toBeLessThanOrEqual(40);
    expect(payloadBytes(tools)).toBeLessThan(60_000);
  });

  it("does not exceed what a client accepts, even with every source", () => {
    const everyKey = Object.keys(PLATFORM_SPECS) as Key[];
    const tools = announced(everyKey, true);
    expect(payloadBytes(tools)).toBeLessThan(120_000);
  });

  it("leaves the rest reachable through search_tools", () => {
    const announcedNames = new Set(announced(THREE, true).map((t) => t.name));
    const total = allTools().filter((t) => THREE.includes(t.platform));
    expect(total.length).toBeGreaterThan(announcedNames.size);
  });
});

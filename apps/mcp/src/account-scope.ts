import type { PlatformKey } from "./registry";

export function normalizeAccountId(platform: PlatformKey, value: string): string {
  const id = String(value).trim();
  if (platform === "google_ads") return id.replace(/^customers\//, "").replace(/-/g, "");
  if (platform === "meta_ads") return id.replace(/^act_/, "");
  if (platform === "ga4") return id.replace(/^properties\//, "");
  return id;
}

export function accountIsSelected(platform: PlatformKey, selected: readonly string[] | undefined, id: string): boolean {
  return selected === undefined || selected.some(value => normalizeAccountId(platform, value) === normalizeAccountId(platform, id));
}

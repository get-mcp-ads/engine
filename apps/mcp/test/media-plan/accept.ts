import { validatePlan as launcherValidate } from "../../src/launcher/policy";

export function validatePlan(input: any) {
  const plan = structuredClone(input);
  for (const g of plan.creativeGroups ?? []) for (const m of g.media) if (m.ratio) {
    const a = plan.assets.find((x: any) => x.id === m.assetId);
    if (!a || a.frozen?.dimensions || a.nativeVerified?.width) continue;
    const [w, h] = String(m.ratio).split(/[:/]/).map(Number), dimensions = { width: 1000, height: Math.round((1000 * h) / w) };
    if (a.native) a.nativeVerified = { ...(a.nativeVerified ?? {}), ...dimensions };
    else a.frozen = { sha256: "0".repeat(64), byteLength: 1, expiresAt: "2099-01-01T00:00:00Z", ...(a.frozen ?? {}), dimensions };
  }
  return launcherValidate(plan);
}

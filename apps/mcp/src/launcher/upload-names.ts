import { sha256Hex } from "../db";
import { canonical } from "./store";
import type { LaunchPlan } from "./schema";

const TIKTOK_UPLOADS = ["tiktok_upload_ad_image", "tiktok_upload_ad_video", "tiktok_upload_music"];
type Plan = Pick<LaunchPlan, "targets"> | { targets: { id: string; platform: string; steps: { id: string; tool: string; arguments: Record<string, unknown> }[] }[] };

export async function uniqueTikTokNames(plan: Plan, seed: (targetId: string, stepId: string) => Record<string, unknown>) {
  for (const target of plan.targets) for (const step of target.steps) {
    if (target.platform !== "tiktok_ads" || !TIKTOK_UPLOADS.includes(step.tool) || typeof step.arguments.fileName !== "string") continue;
    const name = step.arguments.fileName;
    const extension = name.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? "";
    const suffix = "-" + (await sha256Hex(canonical(seed(target.id, step.id)))).slice(0, 32);
    const base = extension ? name.slice(0, -extension.length) : name;
    step.arguments.fileName = base.slice(0, 100 - suffix.length - extension.length).replace(/[\uD800-\uDBFF]$/, "") + suffix + extension;
  }
  return plan;
}

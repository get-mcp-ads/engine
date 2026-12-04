import { MediaError } from "./cloud";
import { launchContract } from "./contract";
import { validateNativeArguments } from "../registry";
import type { Env } from "../types";
import { mediaPreview } from "./media";
import { pinterestStandardTestAllowed, googleStandardTestAllowed, pointer, resolveArguments, testAccountAllowed } from "./policy";
import { stepKey, type Launch, type LaunchStatus, type Step, type StepState, type Target } from "./schema";
import type { LaunchStore } from "./store";
import { snapDeliveryWarnings } from './snapchat';
import { structureNotes } from './limits';
import { MemoryBusy, reserveMemory, stepMemory } from './memory';
import { TIKTOK_UPLOADS, TIKTOK_UPLOAD_LOOKUP_MS, findTikTokUpload, uploadIdentity, uploadReceipt } from './tiktok-upload-lookup';

export type NativeResponse = { content: { type: string; text?: string }[]; isError?: boolean; _meta?: Record<string, unknown> };
export type ExecuteTool = (name: string, args: Record<string, unknown>) => Promise<NativeResponse>;
class GatewayThrottle extends Error {
  constructor(readonly retryAt: string, why = "Gateway quota reached before dispatch.") { super(`${why} Saved progress will resume after ${retryAt}.`); }
}
export const INTERRUPTED_AFTER_MS = 180_000;
export const interrupted = (state: StepState | undefined) =>
  state?.status === "running" && Boolean(state.startedAt) && Date.parse(state.startedAt!) + INTERRUPTED_AFTER_MS < Date.now();
export const OPENAI_INDEX_WAIT_MS = 600_000;
const UPLOAD_LOOKUP_NOTE = "TikTok did not answer this upload in time. The Launcher looks for this exact file in the advertiser's library; the upload is never sent again.";
const OPENAI_INDEX_NOTE = "ChatGPT Ads accepted this object and read back every approved field, but its parent does not list it yet. The Launcher reads the parent again; the create is never sent again.";
function openaiIndexLag(target: Target, result: unknown): result is Record<string, any> {
  const r = result as Record<string, any> | undefined, v = r?.verification as Record<string, unknown> | undefined;
  return target.platform === "openai_ads" && r?.applied === true && v?.fieldsConfirmed === true && v.parentMembershipConfirmed === false && typeof r.result?.id === "string";
}
function openaiIndexCheck(step: Step, receipt: Record<string, any>, args: Record<string, unknown>) {
  const ad = step.tool === "openai_ads_create_ad";
  if (!ad && step.tool !== "openai_ads_create_ad_group" || receipt.action !== step.tool || receipt.requestId !== args.requestId || typeof receipt.mutationId !== "string") return null;
  const parentId = (args.body as Record<string, unknown> | undefined)?.[ad ? "ad_group_id" : "campaign_id"], id = String(receipt.result.id);
  if (typeof parentId !== "string" || !new RegExp(`^${ad ? "ad" : "adgrp"}_[A-Za-z0-9_-]{1,128}$`).test(id)) return null;
  return { id, tool: ad ? "openai_ads_get_ads" : "openai_ads_get_ad_groups", args: { [ad ? "adGroupId" : "campaignId"]: parentId, limit: 500 } };
}
class NativeToolError extends Error {
  constructor(readonly receipt: Record<string, unknown>) {
    super(typeof receipt.error === 'string' ? receipt.error : JSON.stringify(receipt).slice(0, 500));
  }
}
export function nativePayload(response: NativeResponse): Record<string, unknown> {
  const retryAt = response._meta?.gatewayRetryAt;
  if (response.isError && response._meta?.gatewayNotDispatched === true && typeof retryAt === 'string' && Number.isFinite(Date.parse(retryAt)))
    throw new GatewayThrottle(retryAt);
  const providerRetryAt = response._meta?.providerRetryAt;
  if (response.isError && response._meta?.providerNotApplied === 'rate_limited' && typeof providerRetryAt === 'string' && Number.isFinite(Date.parse(providerRetryAt)))
    throw new GatewayThrottle(providerRetryAt, 'The platform asked us to slow down and applied nothing.');
  const first = response.content.find(c => c.type === "text");
  if (response.isError && response._meta?.gatewayNotDispatched === true && retryAt === undefined)
    throw new NativeToolError({ applied: false, outcome: "rejected", notDispatched: true, error: first?.text?.slice(0, 400) || "The gateway sent nothing to the platform." });
  let data: unknown;
  try { data = JSON.parse(first?.text ?? ""); } catch { throw new Error(first?.text?.slice(0, 400) || "Native tool returned no structured result."); }
  if (!data || typeof data !== "object") throw new Error("Native tool returned no structured result.");
  const obj = data as Record<string, unknown>;
  if (response.isError || obj.error || obj.success === false || obj.status === "error") throw new NativeToolError(obj);
  return obj;
}
const message = (e: unknown) => (e instanceof Error ? e.message : "Native operation could not complete.").slice(0, 600);
function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (!value || typeof value !== "object") return typeof value === "string" && value.length > 8000 ? `[Saved value: ${value.length} characters]` : value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, /bytesBase64|image_data|^data$|token|receipt/i.test(k) && typeof v === "string" ? `[Saved ${k}: ${v.length} characters]` : scrub(v)]));
}
function stateOf(launch: Launch, target: Target, step: Step): StepState {
  const value = launch.steps[stepKey(target, step)] ?? { status: "pending" };
  if (interrupted(value))
    return { ...value, status: "unknown", error: "Execution was interrupted. Inspect the provider and saved IDs before creating any replacement; this step will not be retried." };
  return value;
}
export function launchStatus(launch: { approvedAt: string | null; cancelledAt?: string | null; steps: Record<string, StepState>;
  plan: { activate: boolean; intent: string; targets: { id: string; steps: { id: string; phase?: string | null }[] }[] } }): LaunchStatus {
  const states = launch.plan.targets.flatMap(target => target.steps.filter(step => launch.plan.activate || step.phase !== "activate").map(step => {
    const value = launch.steps[stepKey(target, step)];
    return interrupted(value) ? "unknown" : value?.status ?? "pending";
  }));
  const failures = states.some(s => s === "unknown" || s === "blocked");
  const complete = states.every(s => s === "succeeded");
  const inFlight = states.some(s => s === "running");
  return launch.cancelledAt ? "cancelled" : !launch.approvedAt ? "draft" : complete ? (launch.plan.activate ? "activation_submitted" : launch.plan.intent === "create" ? "created_paused" : "completed") : failures ? "needs_attention" : inFlight ? "running" : "in_progress";
}
export function launchView(launch: Launch, includeMedia = false) {
  const targets = launch.plan.targets.map(target => ({ ...target, initialDeliveryState: target.platform === "linkedin_ads" ? "DRAFT" : "PAUSED", steps: target.steps.map(step => ({ ...step, arguments: scrub(step.arguments), ...stateOf(launch, target, step), result: scrub(launch.steps[stepKey(target, step)]?.result), ...(target.platform === 'snapchat_ads' ? { deliveryWarnings: snapDeliveryWarnings(launch.steps[stepKey(target, step)]?.result) } : {}) })) }));
  const states = targets.flatMap(t => t.steps.filter(s => launch.plan.activate || s.phase !== "activate"));
  const failures = states.some(s => s.status === "unknown" || s.status === "blocked");
  const buildComplete = targets.every(t => t.steps.filter(s => s.phase !== "activate").every(s => s.status === "succeeded"));
  const runnable = targets.some(t => {
    const next = t.steps.find(s => s.status !== "succeeded" && (launch.plan.activate || s.phase !== "activate"));
    return next && ["pending", "waiting"].includes(next.status) && (next.phase !== "activate" || buildComplete);
  });
  const nextSteps = targets.map(t => t.steps.find(s => s.status !== 'succeeded' && (launch.plan.activate || s.phase !== 'activate'))).filter(s => s && ['pending','waiting'].includes(s.status));
  const nextRetryAt = nextSteps.length && nextSteps.every(s => s!.retryAt && Date.parse(s!.retryAt) > Date.now())
    ? new Date(Math.min(...nextSteps.map(s => Date.parse(s!.retryAt!)))).toISOString() : undefined;
  return { id: launch.id, revision: launch.revision, approvalHash: launch.hash, title: launch.plan.title, brief: launch.plan.brief,
    intent: launch.plan.intent, activate: launch.plan.activate, createdAt: launch.createdAt, approvedAt: launch.approvedAt, cancelledAt:launch.cancelledAt??null,
    activationAvailable: launch.plan.targets.every(t => t.steps.some(s => s.phase === "activate")),
    activationSupported: true,
    status: launchStatus(launch),
    needsContinuation: Boolean(!launch.cancelledAt && launch.approvedAt && runnable),
    ...(nextRetryAt ? { nextRetryAt } : {}),
    creativeGroups: launch.plan.creativeGroups ?? [], provenance: launch.plan.provenance ?? {},
    contract: launchContract(launch.plan),
    assets: launch.plan.assets.map(a => { const p = mediaPreview(a); return includeMedia ? p : { ...p, previewUrl: undefined }; }), targets,
    notes: [launchContract(launch.plan).delivery + " (LinkedIn: inactive DRAFT). Activation requires a separate explicit approval where supported.", "Provider acceptance does not prove review approval or delivery.", ...launch.plan.targets.filter(t => t.destination === 'web_and_app').map(t => `${t.id}: website and app. Conversions count pixel and app events; ads open the app when it is installed (applink_treatment), otherwise the website.`), ...structureNotes(launch.plan), ...(launch.cancelledAt ? ["Future dispatches are cancelled. An already-dispatched request may still finish; its result and any uncertain quota are retained."] : []), ...(failures ? ["Successful steps were saved. Failed/uncertain mutations are not automatically replayed. Other platforms can finish independently; activation stays blocked until every build succeeds."] : [])],
  };
}
export function reviewed(launch: Launch, revision: number, hash: string) {
  if (launch.revision !== revision || launch.hash !== hash) throw new Error("LAUNCH_REVISION_CHANGED: This approval refers to an older proposal. Reopen and review the current version.");
}

const PARALLEL_TOOLS = new Set([
  "meta_upload_ad_image", "meta_upload_ad_video", "meta_get_uploaded_video", "meta_create_adcreative", "meta_create_ad",
  "tiktok_upload_ad_image", "tiktok_upload_ad_video", "tiktok_upload_music", "tiktok_get_uploaded_video", "tiktok_create_ads", "tiktok_create_smart_plus_ad",
  "x_ads_upload_media", "x_ads_get_media_upload_status", "x_ads_create_media_library_item", "x_ads_create_card", "x_ads_create_ad_post", "x_ads_promote_post",
  "snapchat_create_media", "snapchat_prepare_frozen_upload", "snapchat_upload_frozen_part", "snapchat_finalize_frozen_upload", "snapchat_upload_frozen_image",
  "snapchat_get_media_status", "snapchat_create_creative", "snapchat_create_ad",
  "openai_ads_upload_image", "openai_ads_upload_image_url", "openai_ads_create_ad",
]);
const PARALLEL_STEPS = 6, META_IMAGES_PER_BATCH = 20;
const ACCESS_REUSE_MS = 30_000;
const MAX_STEPS_PER_PASS = 4;
export function withoutImageLinks(result: Record<string, unknown>): Record<string, unknown> {
  const inner = result.result as { images?: Record<string, Record<string, unknown>> } | undefined;
  if (!inner || typeof inner.images !== "object" || inner.images === null) return result;
  const images = Object.fromEntries(Object.entries(inner.images).map(([name, image]) => [name,
    Object.fromEntries(Object.entries(image ?? {}).filter(([field]) => !/^url/.test(field)))]));
  return { ...result, result: { ...inner, images } };
}
export async function executeLaunch(launch: Launch, store: LaunchStore, call: ExecuteTool, env: Env, accessible: (target: Target) => Promise<void>, mediaUrls?: (launch: Launch) => Promise<Record<string, string>>, hydrate?: (plan: Launch["plan"], step: Step) => Promise<Launch["plan"]>) {
  if (!launch.approvedAt) throw new Error("Review and approve this proposal before executing it.");
  const deadline = Date.now() + 25_000;
  const checkedAt = new Map<string, number>();
  const recheck = async (target: Target) => {
    const at = checkedAt.get(target.id);
    if (at !== undefined && Date.now() - at < ACCESS_REUSE_MS) return;
    await accessible(target);
    checkedAt.set(target.id, Date.now());
  };
  async function runTarget(target: Target, phase: "build" | "activate") {
    const initial = await store.progress(launch);
    const first = target.steps.find(s => (phase === 'activate' ? s.phase === 'activate' : s.phase !== 'activate') && stateOf(initial,target,s).status !== 'succeeded');
    if (!first || initial.cancelledAt) return;
    const firstState = stateOf(initial,target,first);
    if (!['pending','waiting'].includes(firstState.status) || firstState.retryAt && Date.parse(firstState.retryAt) > Date.now()) return;
    if (!testAccountAllowed(target, env)) throw new Error(`Sandbox account not allowlisted: ${target.platform}/${target.accountId}. No provider call was made.`);
    await recheck(target);
    if (target.platform === "snapchat_ads" && env.LAUNCHER_MODE !== "production") {
      try {
        const account = nativePayload(await call("snapchat_health_check", { adAccountId: target.accountId }));
        if (account.id !== target.accountId || account.test !== true) throw new Error("Snapchat acceptance requires a native test:true account. No mutation was made.");
      } catch (error) {
        if (!(error instanceof GatewayThrottle)) throw error;
        const attempt = crypto.randomUUID();
        if (await store.claim(initial,stepKey(target,first),attempt)) await store.finish(initial,stepKey(target,first),attempt,{status:'waiting',retryAt:error.retryAt,error:message(error)});
        return;
      }
    }
    let done = 0;
    const steps = target.steps.filter(s => phase === "activate" ? s.phase === "activate" : s.phase !== "activate");
    const refs = (step: Step) => [...JSON.stringify(step.arguments).matchAll(/"\$ref":"([A-Za-z][A-Za-z0-9_-]{0,63})#/g)].map(m => m[1]);
    const checksOf = new Map<string, string[]>();
    for (const step of steps) if (step.phase === "check") for (const id of refs(step)) checksOf.set(id, [...checksOf.get(id) ?? [], step.id]);
    const deps = (step: Step) => refs(step).flatMap(id => [id, ...(checksOf.get(id) ?? []).filter(check => check !== step.id)]);
    const independent = (step: Step, current: Launch) => phase === "build" && PARALLEL_TOOLS.has(step.tool)
      && (step.phase === "check" || steps.some(other => other.tool === step.tool && other.id !== step.id && current.steps[stepKey(target, other)]?.status === "succeeded"))
      && deps(step).every(id => current.steps[stepKey(target, { ...step, id })]?.status === "succeeded");
    const lockOf = (step: Step) => /^tiktok_create_(ads|smart_plus_ad)$/.test(step.tool)
      ? JSON.stringify((step.arguments.configuration as Record<string, unknown> | undefined)?.adgroup_id ?? step.arguments.adgroup_id ?? null) : "";
    async function runStep(step: Step): Promise<boolean> {
      const current = await store.progress(launch), key = stepKey(target, step), state = stateOf(current, target, step);
      if(current.cancelledAt)return false;
      if (state.status === "succeeded") return true;
      if (!["pending", "waiting"].includes(state.status) || Date.now() >= deadline) return false;
      if (state.retryAt && Date.parse(state.retryAt) > Date.now()) return false;
      const need = stepMemory(current.plan, step);
      let release: (() => void) | undefined;
      if (need) try { release = await reserveMemory(need, Math.max(5_000, deadline - Date.now())); } catch (e) { if (e instanceof MemoryBusy) return false; throw e; }
      try {
        let args: Record<string, unknown>;
        try {
          const standardGoogleTest = env.LAUNCHER_MODE !== "production" && googleStandardTestAllowed(target, env);
          if ((standardGoogleTest || env.LAUNCHER_MODE !== "production" && pinterestStandardTestAllowed(target, env)) && launch.plan.activate) throw new Error("Standard acceptance accounts only permit paused proposals. Remove activation before approval.");
          const results = Object.fromEntries(target.steps.filter(s => current.steps[stepKey(target, s)]?.status === "succeeded").map(s => [s.id, current.steps[stepKey(target, s)].result]));
          const urls = mediaUrls && JSON.stringify(step.arguments).includes('"field":"url"') ? await mediaUrls(current) : undefined;
          args = resolveArguments(step, target, hydrate ? await hydrate(current.plan, step) : current.plan, results, urls);
          if (target.platform === "google_ads" && ["google_ads_apply_plan", "google_ads_upload_video", "google_ads_get_video_upload"].includes(step.tool)) {
            args.testAccountOnly = env.LAUNCHER_MODE !== "production" && !standardGoogleTest;
          }
          validateNativeArguments(step.tool, args);
        } catch (e) {
          const attempt = crypto.randomUUID();
          if (await store.claim(current, key, attempt)) await store.finish(current, key, attempt, { status: "blocked", error: message(e), ...(e instanceof MediaError && e.code === "MEDIA_EXPIRED" ? { retryableMedia: true } : {}) });
          return false;
        }
        if (state.status === "waiting" && openaiIndexLag(target, state.result)) {
          const receipt = state.result, check = openaiIndexCheck(step, receipt, args), attempt = crypto.randomUUID();
          if (!await store.claim(current, key, attempt)) return false;
          const since = state.indexPendingSince ?? new Date().toISOString();
          let listed = false;
          if (check) try {
            const page = nativePayload(await call(check.tool, { adAccountId: target.accountId, ...check.args }));
            listed = Array.isArray(page.data) && page.data.some(o => (o as { id?: unknown } | null)?.id === check.id);
          } catch { /* A failed read keeps the step waiting; it never permits a write. */ }
          if (listed) {
            const { message: _incomplete, ...rest } = receipt;
            await store.finish(current, key, attempt, { status: "succeeded", result: { ...rest, verification: { ...receipt.verification, confirmed: true, parentMembershipConfirmed: true, inventoryConfirmedAt: new Date().toISOString() }, reconciliationRequired: false } });
            done++;
            return true;
          }
          const expired = !check || Date.parse(since) + OPENAI_INDEX_WAIT_MS < Date.now();
          await store.finish(current, key, attempt, expired
            ? { status: "unknown", settledAt: new Date().toISOString(), result: receipt, error: "ChatGPT Ads still does not list this acknowledged object under its parent. Reconcile the saved receipt; no POST or replacement was made." }
            : { status: "waiting", indexPendingSince: since, result: receipt, error: OPENAI_INDEX_NOTE });
          return false;
        }
        if (state.status === "waiting" && state.uploadLookupSince && target.platform === "tiktok_ads") {
          const identity = uploadIdentity(step, current.plan), since = Date.parse(state.uploadLookupSince), receipt = state.result, attempt = crypto.randomUUID();
          if (!identity || !Number.isFinite(since) || !await store.claim(current, key, attempt)) return false;
          let lookup: Awaited<ReturnType<typeof findTikTokUpload>>;
          try { lookup = await findTikTokUpload(async (name, a) => nativePayload(await call(name, a)), target.accountId, identity, since, since + TIKTOK_UPLOAD_LOOKUP_MS); }
          catch (e) { lookup = { status: "unreadable", why: message(e) }; }
          if (lookup.status === "found") {
            await store.finish(current, key, attempt, { status: "succeeded", result: uploadReceipt(step, lookup, identity, receipt) });
            done++;
            return true;
          }
          const expired = since + TIKTOK_UPLOAD_LOOKUP_MS < Date.now();
          await store.finish(current, key, attempt, lookup.status === "several" || expired
            ? { status: "unknown", settledAt: new Date().toISOString(), ...(receipt ? { result: receipt } : {}), error: lookup.status === "several"
              ? `TikTok lists ${lookup.ids.length} files named ${identity.fileName} from this attempt (${lookup.ids.join(", ")}). None is attached automatically; nothing was uploaded again.`
              : `TikTok did not answer this upload and its library still has no file named ${identity.fileName} of this size. Reconcile before any retry; nothing was uploaded again.` }
            : { status: "waiting", uploadLookupSince: state.uploadLookupSince, retryAt: new Date(Date.now() + 15_000).toISOString(), ...(receipt ? { result: receipt } : {}), error: UPLOAD_LOOKUP_NOTE });
          return false;
        }
        const attempt = crypto.randomUUID();
        if (!await store.claim(current, key, attempt)) return false;
        let dispatched = false, dispatchedAt = 0;
        let result: Record<string, unknown> | undefined;
        try {
          if (step.phase === "check") {
            result = nativePayload(await call(step.tool, args));
            if (["pinterest_get_video_upload", "snapchat_get_media_status", "x_ads_get_media_upload_status"].includes(step.tool) && result.failed === true) {
              await store.finish(current, key, attempt, { status: "blocked", result, error: "The provider could not process this medium. Inspect the saved media ID and provide a corrected asset; the original upload will not be replayed." });
              return false;
            }
            let ready = false;
            try { ready = pointer(result, step.ready!.path) === step.ready!.equals; } catch { /* Still processing or no result yet. */ }
            await store.finish(current, key, attempt, { status: ready ? "succeeded" : "waiting", result });
            if (!ready) return false;
          } else {
            const preview = nativePayload(await call(step.tool, { ...args, confirm: false }));
            const execution = { ...args, confirm: true,
              ...(typeof preview.planHash === "string" ? { expectedPlanHash: preview.planHash } : {}),
              ...(typeof preview.previewToken === "string" ? { previewToken: preview.previewToken } : {}),
              ...(typeof preview.expectedSnapshot === "string" ? { expectedSnapshot: preview.expectedSnapshot } : {}),
              ...(typeof preview.confirmationToken === "string" ? { confirmationToken: preview.confirmationToken } : {}),
              ...(step.tool === "rtb_house_update_campaign_status" && typeof (preview.change as Record<string, unknown>)?.currentStatus === "string" && !args.expectedStatus
                ? { expectedStatus: (preview.change as Record<string, unknown>).currentStatus } : {}),
            };
            await recheck(target);
      if (target.platform === "snapchat_ads" && env.LAUNCHER_MODE !== "production") {
        const account = nativePayload(await call("snapchat_health_check", { adAccountId: target.accountId }));
        if (account.id !== target.accountId || account.test !== true) throw new Error("Snapchat acceptance requires a native test:true account. No mutation was made.");
      }
            if((await store.progress(launch)).cancelledAt){
              await store.finish(current,key,attempt,{status:'blocked',error:'Launch cancelled before dispatch.'});return false;
            }
            dispatched = true; dispatchedAt = Date.now();
            result = nativePayload(await call(step.tool, execution));
            if (result.applied === false && result.unchanged !== true) throw new Error("Provider did not acknowledge applying the operation. Reconcile before any retry.");
            if ((result.verification as Record<string, unknown> | undefined)?.confirmed === false) {
              if (openaiIndexLag(target, result)) {
                await store.finish(current, key, attempt, { status: "waiting", indexPendingSince: new Date().toISOString(), result, error: OPENAI_INDEX_NOTE });
                return false;
              }
              throw new Error("Provider acknowledged the write, but readback did not confirm the expected state. The receipt is saved; reconcile it before continuing. Do not recreate the object.");
            }
            await store.finish(current, key, attempt, { status: "succeeded", result: step.tool === "meta_upload_ad_image" ? withoutImageLinks(result) : result });
          }
          done++;
          return true;
        } catch (e) {
          if (e instanceof GatewayThrottle) {
            await store.finish(current,key,attempt,{status:'waiting',retryAt:e.retryAt,error:message(e)});
            return false;
          }
          if (e instanceof NativeToolError) result = e.receipt;
          const rejected = result?.applied === false && result?.outcome === 'rejected' || result?.applied !== true && result?.outcome === 'not_applied';
          const status = rejected ? "blocked" : dispatched ? "unknown" : step.phase === "check" ? "waiting" : "blocked";
          if (status === "unknown" && target.platform === "tiktok_ads" && TIKTOK_UPLOADS[step.tool] && result?.applied !== true && uploadIdentity(step, current.plan)) {
            await store.finish(current, key, attempt, { status: "waiting", uploadLookupSince: new Date(dispatchedAt).toISOString(), retryAt: new Date(Date.now() + 10_000).toISOString(), ...(result ? { result } : {}), error: UPLOAD_LOOKUP_NOTE });
            return false;
          }
          await store.finish(current, key, attempt, { status, ...(status === "unknown" ? { settledAt: new Date().toISOString() } : {}), ...(result ? { result } : {}), error: message(e) });
          return false;
        }
      } finally { release?.(); }
    }
    for (let i = 0; i < steps.length;) {
      const current = await store.progress(launch);
      if (current.cancelledAt) return;
      while (i < steps.length && stateOf(current, target, steps[i]).status === "succeeded") i++;
      if (i >= steps.length || done >= MAX_STEPS_PER_PASS || Date.now() >= deadline) return;
      const batch = [steps[i]], locks = new Set([lockOf(steps[i])]);
      if (independent(steps[i], current)) {
        const room = (next: Step) => batch.length < ([...batch, next].every(s => s.tool === "meta_upload_ad_image") ? META_IMAGES_PER_BATCH : PARALLEL_STEPS);
        for (let j = i + 1; j < steps.length && room(steps[j]); j++) {
          const status = stateOf(current, target, steps[j]).status;
          if (status === "succeeded") continue;
          const open = status === "pending" || status === "waiting" && steps[j].phase === "check";
          if (!open || !PARALLEL_TOOLS.has(steps[j].tool)) break;
          const lock = lockOf(steps[j]);
          if (independent(steps[j], current) && !(lock && locks.has(lock))) { batch.push(steps[j]); locks.add(lock); }
        }
      }
      const outcomes = await Promise.all(batch.map(runStep));
      if (outcomes.some(ok => !ok)) return;
      i++;
    }
  }
  async function parallel(phase: "build" | "activate") {
    const outcomes: PromiseSettledResult<void>[] = new Array(launch.plan.targets.length);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(2, launch.plan.targets.length) }, async () => {
      while (cursor < launch.plan.targets.length) {
        const index = cursor++;
        try { await runTarget(launch.plan.targets[index], phase); outcomes[index] = { status: "fulfilled", value: undefined }; }
        catch (reason) { outcomes[index] = { status: "rejected", reason }; }
      }
    }));
    return outcomes;
  }
  const outcomes = await parallel("build");
  const latest = await store.progress(launch);
  const built = latest.plan.targets.every(t => t.steps.filter(s => s.phase !== "activate").every(s => latest.steps[stepKey(t, s)]?.status === "succeeded"));
  const activationOutcomes = built && latest.plan.activate && outcomes.every(o => o.status === "fulfilled")
    ? await parallel("activate") : [];
  return { launch: await store.progress(launch), errors: [...outcomes, ...activationOutcomes].flatMap(o => o.status === "rejected" ? [message(o.reason)] : []) };
}

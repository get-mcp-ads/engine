import { sha256Hex } from "../db";
import type { z } from "zod";
import { PLANS } from "@get-mcp-ads/db/plans";
import type { BoundAccount, Env } from "../types";
import type { PlatformKey } from "../registry";
import { bindAttachments, importAssets } from "./media";
import { launcherOptions, testAccountAllowed, validatePlan } from "./policy";
import { launcherSchemas, type LaunchPlan, type Target } from "./schema";
import type { Launch } from "./schema";
import { canonical, type LaunchStore } from "./store";
import { executeLaunch, launchView, reviewed, type ExecuteTool } from "./engine";
import { bindNativeMedia, checkStepNativeMedia } from './native-media';
import { reconcileStep } from './reconcile';
import { retryRejectedStep } from './recovery';
import { adaptMetaDestinations, chooseDestination } from './meta-destination';
import { checkTikTokLocations } from './tiktok-locations';
import { checkTikTokBudgets } from './tiktok-budgets';
import { amendSteps, createdObjects, mediaIdentity } from './amend';
import { stepKey } from './schema';
import { duplicatePlan, metaStudyAdsPlan } from './duplicate';
import { uniqueTikTokNames } from './upload-names';
import { LARGE_LAUNCH_ADS, launchUsage } from './limits';
import { launchAdCount } from './ad-count';
import { MediaError } from './errors';
import { applyConvention, type Convention } from './naming-check';
import { destinationNotes, withClientUtm, type UtmLookup } from './utm';
import { checkXAccounts } from './x-account';
import { metaSpecialCategoryNotes } from './meta-special-categories';

type Request = { [K in keyof typeof launcherSchemas]: { name: K; args: z.infer<typeof launcherSchemas[K]> } }[keyof typeof launcherSchemas];
export async function launcherWorkspace(toolName: keyof typeof launcherSchemas, raw: Record<string, unknown>, deps: {
  store: LaunchStore; account: BoundAccount; env: Env; only?: PlatformKey;
  accessible: (target: Target) => Promise<void>; call: ExecuteTool;
  freeze?: (plan: LaunchPlan, requestId: string) => Promise<LaunchPlan>;
  reserve?: (launch: Launch) => Promise<void>;
  enqueue?: (launch: Launch) => Promise<void>;
  hydrate?: (plan: LaunchPlan, step: import("./schema").Step) => Promise<LaunchPlan>;
  mediaUrls?: (launch: Launch) => Promise<Record<string, string>>;
  cancel?: (launch:Launch)=>Promise<Launch>;
  assigned?: (target: Target) => Promise<void>;
  reconciled?: (launch:Launch)=>Promise<void>;
  explicitContinuation?: boolean;
  usage?: (launch: Launch) => Promise<{ used: number; reserved: boolean }>;
  conventions?: () => Promise<(target: Pick<Target, 'platform' | 'accountId'>) => Convention | null>;
  utms?: () => Promise<UtmLookup>;
  pages?: typeof fetch;
}) {
  const { store, env, account, accessible, only, call } = deps;
  const { name, args: parsed } = { name: toolName, args: launcherSchemas[toolName].parse(raw) } as Request;
  async function shown<T extends object>(view: T, launch: Launch) {
    if (!deps.usage) return view;
    try { const u = await deps.usage(launch); return { ...view, usage: launchUsage(launch, account.plan, u.used, u.reserved) }; } catch { return view; }
  }
  async function named(plan: LaunchPlan, kept?: (name: string) => boolean) {
    if (!deps.conventions) return plan;
    const r = applyConvention(plan, await deps.conventions(), kept);
    if (r.refused.length) throw new MediaError('NAMING_NONCONFORMING', `Names outside the naming convention of ${r.client}: ${r.refused.slice(0, 8).join(' | ')}${r.refused.length > 8 ? ` (and ${r.refused.length - 8} more)` : ''}. Read it with get_launcher_client_settings and write these names as it says. Nothing was prepared.`);
    return r.plan;
  }
  const noted = <T extends object>(view: T, notes: string[]) => notes.length && Array.isArray((view as { notes?: unknown }).notes) ? { ...view, notes: [...(view as unknown as { notes: string[] }).notes, ...notes] } : view;
  async function scope(plan: LaunchPlan) {
    for (const target of plan.targets) {
      if (only && target.platform !== only) throw new Error(`This endpoint only serves ${only}. Use the full MCP endpoint for a multi-platform launch.`);
      await accessible(target);
    }
  }
  if (name === "get_launcher_options") return launcherOptions(env, only, parsed.platform, parsed.toolName);
  if (name === "list_campaign_launches") {
    const { launches, nextCursor } = await store.list(parsed);
    const filtered = Boolean(parsed.status || parsed.platform);
    return { launches, hasMore: nextCursor !== null, nextCursor,
      ...(nextCursor ? { next: `${filtered ? "More launches may match" : "More launches exist"}: call list_campaign_launches again with cursor set to nextCursor${filtered ? " and the same filters" : ""}.` } : {}) };
  }
  if (name === "prepare_campaign_launch" && "requestId" in parsed && "plan" in parsed) {
    if (parsed.plan.assets.some(a => a.reuse)) throw new Error("Asset reuse is only available when revising the same saved proposal.");
    await scope(parsed.plan);
    const inputHash = await sha256Hex(canonical(parsed.plan));
    const prior = await store.find(parsed.requestId, inputHash);
    if (prior) { await scope(prior.plan); return shown(launchView(prior), prior); }
    const tagged = withClientUtm(await named(parsed.plan), deps.utms ? await deps.utms() : null);
    const pageNotes = deps.pages ? await destinationNotes(tagged.urls, deps.pages) : [];
    const bound = await adaptMetaDestinations(await bindNativeMedia(bindAttachments(tagged.plan, parsed.files), call), call, 'fill');
    checkTikTokBudgets(bound);
    await checkTikTokLocations(bound, call);
    const plan = deps.freeze ? await deps.freeze(bound, parsed.requestId) : await importAssets(bound, env); validatePlan(plan);
    const xNotes = [...await checkXAccounts(plan, call), ...metaSpecialCategoryNotes(plan), ...tagged.notes, ...pageNotes];
    const saved = await store.create(parsed.requestId, inputHash, plan);
    return shown(noted(launchView(saved), xNotes), saved);
  }
  if (name === "prepare_campaign_duplicate" && "campaignId" in parsed) {
    const inputHash = await sha256Hex(canonical({ duplicate: parsed }));
    const prior = await store.find(parsed.requestId, inputHash);
    if (prior) { await scope(prior.plan); return shown(launchView(prior), prior); }
    await scope({ targets: [{ id: "source", platform: parsed.platform, accountId: parsed.accountId, currency: "XXX", formats: ["image"], steps: [] }] } as unknown as LaunchPlan);
    const plan = await named(await duplicatePlan(parsed, call), n => n !== parsed.name); validatePlan(plan);
    const saved = await store.create(parsed.requestId, inputHash, plan);
    return shown(launchView(saved), saved);
  }
  if (name === "prepare_study_ads" && "studyId" in parsed) {
    const inputHash = await sha256Hex(canonical({ studyAds: parsed }));
    const prior = await store.find(parsed.requestId, inputHash);
    if (prior) { await scope(prior.plan); return shown(launchView(prior), prior); }
    await scope({ targets: [{ id: "source", platform: "meta_ads", accountId: parsed.accountId, currency: "XXX", formats: ["image"], steps: [] }] } as unknown as LaunchPlan);
    const plan = await named(await metaStudyAdsPlan(parsed, call), () => true); validatePlan(plan);
    const saved = await store.create(parsed.requestId, inputHash, plan);
    return shown(launchView(saved), saved);
  }
  if (!("id" in parsed)) throw new Error("Campaign proposal ID required.");
  let launch = await store.read(parsed.id);
  if (name === "open_campaign_launch" || name === "cancel_campaign_launch") {
    for (const target of launch.plan.targets) {
      if (only && target.platform !== only) throw new Error(`This endpoint only serves ${only}. Use the full MCP endpoint for a multi-platform launch.`);
      if (name === "open_campaign_launch") await (deps.assigned ?? accessible)(target);
    }
  } else await scope(launch.plan);
  if ("revision" in parsed && "approvalHash" in parsed) reviewed(launch, parsed.revision, parsed.approvalHash);
  if (name === "open_campaign_launch") return shown(launchView(launch), launch);
  if(name==='reconcile_campaign_launch_step'&&'targetId' in parsed&&'stepId' in parsed){
    const next=await reconcileStep(launch,parsed.targetId,parsed.stepId,store,call);
    await deps.reconciled?.(next);return launchView(next);
  }
  if(name==='cancel_campaign_launch'){
    if(!deps.cancel)throw new Error('Launch cancellation is not configured.');
    return launchView(await deps.cancel(launch));
  }
  if(launch.cancelledAt)throw new Error('This launch was cancelled. Existing native results remain available; continuation cannot restart it.');
  if(name==='retry_campaign_launch_step'&&'targetId' in parsed&&'stepId' in parsed&&'attempt' in parsed){
    const {launch:next,validatedByMeta}=await retryRejectedStep(launch,parsed.targetId,parsed.stepId,parsed.attempt,store,call);
    await deps.reconciled?.(next);
    return {...launchView(next),nextAction:`${validatedByMeta?'The exact rejected step passed Meta validation.':'The refused step may be sent once more, unchanged.'} Explicitly continue this same approved launch to release its recovery hold; background jobs cannot release it and successful steps will not be repeated.`};
  }
  const saveRevision = (current: Launch, plan: LaunchPlan) => {
    if (!createdObjects(current)) return store.revise(current, plan);
    if (!store.amend) throw new Error("This launch already created objects and cannot be revised here.");
    return store.amend(current, plan, amendSteps(current, plan));
  };
  if (name === "set_campaign_launch_activation" && "activate" in parsed) {
    if (launch.approvedAt) throw new Error("This proposal is already approved. Prepare a separate activation proposal.");
    const plan = { ...launch.plan, activate: parsed.activate }; validatePlan(plan);
    const revised = await saveRevision(launch, plan);
    return shown(launchView(revised), revised);
  }
  if (name === "set_campaign_launch_destination" && "destination" in parsed) {
    if (launch.approvedAt) throw new Error("This proposal is already approved. Its destination is part of that approval.");
    const plan = await adaptMetaDestinations(chooseDestination(launch.plan, parsed.targetId, parsed.destination), call, 'fill', (target, step) => launch.steps[stepKey(target, step)]?.status === "succeeded"); validatePlan(plan);
    const revised = await saveRevision(launch, plan);
    return shown(launchView(revised), revised);
  }
  if (name === "revise_campaign_launch" && "plan" in parsed) {
    const amending = Boolean(launch.approvedAt) || createdObjects(launch);
    if (amending) { if (!store.amend) throw new Error("An approved proposal is immutable. Prepare a new edit/pause/activation proposal using the saved entity IDs."); amendSteps(launch, launch.plan); }
    await scope(parsed.plan);
    const assets = parsed.plan.assets.map(asset => {
      if (!asset.reuse) return asset;
      const saved = launch.plan.assets.find(a => a.id === asset.id);
      if (!saved || !saved.bytesBase64 && !saved.mediaId && !saved.native || saved.mimeType !== asset.mimeType) throw new Error("A reused asset must exist in this proposal with the same MIME type.");
      return { ...saved, name: asset.name };
    });
    const created = (target: Target, step: import("./schema").Step) => amending && launch.steps[stepKey(target, step)]?.status === "succeeded";
    const tagged = withClientUtm(await named({ ...parsed.plan, assets }), deps.utms ? await deps.utms() : null, created);
    const pageNotes = deps.pages ? await destinationNotes(tagged.urls, deps.pages) : [];
    const bound = await adaptMetaDestinations(await bindNativeMedia(bindAttachments(tagged.plan, parsed.files), call), call, 'fill', created);
    checkTikTokBudgets(bound, created);
    await checkTikTokLocations(bound, call, created);
    const requestId = `${launch.requestId}:revision:${launch.revision+1}`;
    let plan: LaunchPlan;
    if (amending) {
      const kept = new Set(bound.assets.filter(a => a.reuse === undefined && launch.plan.assets.some(s => s.id === a.id && mediaIdentity(s) === mediaIdentity(a))).map(a => a.id));
      const fresh = { ...bound, assets: bound.assets.filter(a => !kept.has(a.id)) };
      const frozen = fresh.assets.length ? deps.freeze ? await deps.freeze(fresh, requestId) : await importAssets(fresh, env) : fresh;
      plan = { ...bound, assets: bound.assets.map(a => kept.has(a.id) ? a : frozen.assets.find(f => f.id === a.id)!) };
    } else plan = deps.freeze ? await deps.freeze(bound, requestId) : await importAssets(bound, env);
    validatePlan(plan);
    const xNotes = [...await checkXAccounts(plan, call, created), ...metaSpecialCategoryNotes(plan, created), ...tagged.notes, ...pageNotes];
    if (amending) { const amended = await store.amend!(launch, plan, amendSteps(launch, plan)); return { ...await shown(noted(launchView(amended), xNotes), amended), nextAction: "Amended revision saved. Created objects are kept and will not be recreated. Show the changes, get the person's approval, then call publish_campaign_launch with this revision and approvalHash." }; }
    const revised = await store.revise(launch, plan);
    return shown(noted(launchView(revised), xNotes), revised);
  }
  if (name === "duplicate_campaign_launch" && "requestId" in parsed && "title" in parsed) {
    if (launch.plan.intent !== "create") throw new Error("Only creation proposals can be duplicated. Prepare an explicit creation proposal for an existing campaign.");
    const plan = structuredClone({ ...launch.plan, title: parsed.title, activate: false });
    await uniqueTikTokNames(plan, (targetId, stepId) => ({ source: launch.id, revision: launch.revision, requestId: parsed.requestId, targetId, stepId }));
    for (const target of plan.targets) for (const step of target.steps) {
      if (target.platform === "openai_ads" && typeof step.arguments.requestId === "string") {
        const h = await sha256Hex(canonical({ source: launch.id, revision: launch.revision, requestId: parsed.requestId, targetId: target.id, stepId: step.id, openai: step.arguments.requestId }));
        step.arguments.requestId = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
      }
      if (target.platform === "tiktok_ads" && step.tool.startsWith("tiktok_create_smart_plus_")) {
        const configuration = step.arguments.configuration as Record<string, unknown>;
        if (configuration?.request_id) configuration.request_id = String(BigInt("0x" + crypto.randomUUID().replace(/-/g, "").slice(0, 15)) + 1n);
      }
    }
    validatePlan(plan);
    const hash = await sha256Hex(canonical({ source: launch.id, revision: launch.revision, title: parsed.title }));
    const saved = await store.create(parsed.requestId, hash, plan);
    return shown(launchView(saved), saved);
  }
  for (const target of launch.plan.targets) if (!testAccountAllowed(target, env)) throw new Error(`Sandbox account not allowlisted: ${target.platform}/${target.accountId}. No provider request was made.`);
  validatePlan(launch.plan);
  if (name === "publish_campaign_launch" && !launch.approvedAt && "confirm" in parsed) {
    let ads = 0; try { ads = launchAdCount(launch); } catch { /* reserve refuses it */ }
    if (ads > LARGE_LAUNCH_ADS && parsed.confirmAdCount !== ads) throw new MediaError("LARGE_LAUNCH_CONFIRMATION_REQUIRED", `This launch creates ${ads} ads. Ask the person to confirm the exact number (in the Launcher card or in chat), then publish with confirmAdCount: ${ads}.`);
  }
  if (name === "publish_campaign_launch" && !launch.approvedAt) {
    const created = (target: Target, step: import("./schema").Step) => launch.steps[stepKey(target, step)]?.status === "succeeded";
    await adaptMetaDestinations(launch.plan, call, 'check', created);
    await checkXAccounts(launch.plan, call, created);
    checkTikTokBudgets(launch.plan, created);
    await checkTikTokLocations(launch.plan, call, created);
  }
  if (name === "publish_campaign_launch") { await deps.reserve?.(launch); launch = await store.approve(launch); }
  if (name !== "publish_campaign_launch" && name !== "continue_campaign_launch") throw new Error("Unknown Launcher operation.");
  if (!launch.approvedAt) throw new Error("Review and approve this proposal before executing it.");
  if(name==='continue_campaign_launch'&&deps.explicitContinuation===true){
    for(const [key,state] of Object.entries(launch.steps))if(state.status==='blocked'&&state.recovery?.awaitingContinuation===true){
      if(!store.releaseRetry)throw new Error('Recovery continuation is not configured.');
      await store.releaseRetry(launch,key,state);
    }
    launch=await store.read(launch.id);
  }
  if (deps.enqueue) {
    const view = await shown(launchView(launch), launch);
    if (!view.needsContinuation && view.status !== "in_progress" && view.status !== "running") return view;
    await deps.enqueue(launch);
    return { ...view, background: true, nextAction: "Creation continues in the background. Reopen this launch to read progress." };
  }
  const result = await executeLaunch(launch, store, call, env, accessible, deps.mediaUrls, async (plan,step)=>{
    await checkStepNativeMedia(plan,step,call);
    return deps.hydrate ? deps.hydrate(plan,step) : plan;
  });
  return { ...launchView(result.launch), errors: result.errors };
}

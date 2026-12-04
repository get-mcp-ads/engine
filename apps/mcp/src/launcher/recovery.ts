import { nativePayload, type ExecuteTool } from './engine';
import { conclusiveRejection } from './meta-destination';
import { resolveArguments, validatePlan } from './policy';
import { stepKey, type Launch, type StepState } from './schema';
import type { LaunchStore } from './store';

type Row = Record<string, unknown>;
const obj = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};

export function isRecoverableMetaCheckpoint(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as Record<string, any>;
  return receipt.applied === false && receipt.outcome === 'rejected'
    && receipt.code === 31 && receipt.subcode === 3858385
    && Number.isInteger(receipt.httpStatus) && (receipt.httpStatus === 200 || receipt.httpStatus >= 400 && receipt.httpStatus < 500)
    && receipt.is_transient !== true && receipt.success !== true && !receipt.id && !receipt.result?.id
    && receipt.recovery?.type === 'meta_security_checkpoint' && receipt.recovery?.version === 1;
}

const CREATED = new Set(['id', 'id_str', 'campaign_id', 'adgroup_id', 'adset_id', 'ad_id', 'ad_ids', 'creative_id', 'creative_ids', 'smart_plus_ad_id',
  'copied_campaign_id', 'copied_adset_id', 'copied_ad_id', 'resourceName', 'mutateOperationResponses', 'CampaignIds', 'AdGroupIds', 'AdIds',
  'post_id', 'card_uri', 'media_key', 'mediaId', 'video_id', 'image_id', 'image_ids', 'uploadId', 'existingPixels']);
function namesObject(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object' || depth > 8) return false;
  if (Array.isArray(value)) return value.some(v => namesObject(v, depth + 1));
  return Object.entries(value).some(([k, v]) => CREATED.has(k) && v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length) || namesObject(v, depth + 1));
}

export function retryableRejection(state: StepState | undefined): boolean {
  if (state?.status !== 'blocked' || !state.attempt) return false;
  if (isRecoverableMetaCheckpoint(state.result)) return true;
  const r = obj(state.result), verification = obj(r.verification);
  const readBack = r.applied === false && r.outcome === 'not_applied' && verification.mode === 'readback_after_error' && verification.notApplied === true;
  if (!conclusiveRejection(state) && !readBack) return false;
  if (r.is_transient === true || typeof r.httpStatus === 'number' && r.httpStatus >= 500 && !readBack) return false;
  return !namesObject(readBack ? { ...r, verification: undefined } : state.result);
}

const NO_META_VALIDATION = 'This endpoint does not expose validate_only';

export async function retryRejectedStep(launch: Launch, targetId: string, stepId: string, attempt: string, store: LaunchStore, call: ExecuteTool) {
  if (!launch.approvedAt || launch.cancelledAt) throw new Error('Only an unchanged, approved and open launch can recover a rejected step.');
  const target = launch.plan.targets.find(t => t.id === targetId), step = target?.steps.find(s => s.id === stepId);
  if (!target || !step || step.phase === 'check')
    throw new Error('Recovery is only supported for a conclusively rejected creation, change or activation step of this launch.');
  const key = stepKey(target, step), state = launch.steps[key];
  if (state?.status === 'unknown')
    throw new Error('This step has an uncertain outcome, not a refusal. Call reconcile_campaign_launch_step for it first: when the platform shows nothing was created, the step becomes a refusal that can be retried. Do not create a replacement.');
  if (state?.status !== 'blocked' || state.attempt !== attempt || !retryableRejection(state))
    throw new Error('This exact attempt has no supported conclusive rejection receipt. Keep uncertain outcomes unresolved; do not create a replacement.');
  const unfinished = (phase: 'build' | 'activate') => target.steps.find(s => (phase === 'build' ? s.phase !== 'activate' : s.phase === 'activate') && launch.steps[stepKey(target, s)]?.status !== 'succeeded');
  if (step.phase === 'activate' ? unfinished('build') || unfinished('activate')?.id !== step.id : unfinished('build')?.id !== step.id)
    throw new Error('An earlier step must be resolved before this rejected step can be retried.');
  if (!store.retryRejected) throw new Error('Rejected-step recovery is not configured.');
  validatePlan(launch.plan);
  let validatedByMeta = false;
  if (target.platform === 'meta_ads' && !JSON.stringify(step.arguments).includes('"$asset"')) {
    const results = Object.fromEntries(target.steps.filter(s => launch.steps[stepKey(target, s)]?.status === 'succeeded').map(s => [s.id, launch.steps[stepKey(target, s)].result]));
    const args = resolveArguments(step, target, launch.plan, results);
    let validation: Row | undefined;
    try { validation = nativePayload(await call(step.tool, { ...args, validateOnly: true })); }
    catch (e) { if (!(e instanceof Error) || !e.message.startsWith(NO_META_VALIDATION)) throw new Error(`Meta did not confirm validation of the exact rejected step (${e instanceof Error ? e.message.slice(0, 300) : 'no answer'}). Its saved checkpoint remains unchanged.`); }
    if (validation && (validation.applied !== false || validation.validatedByMeta !== true))
      throw new Error('Meta did not confirm validation of the exact rejected step. Its saved checkpoint remains unchanged.');
    validatedByMeta = Boolean(validation);
  }
  await store.retryRejected(launch, key, state, new Date().toISOString());
  return { launch: await store.read(launch.id), validatedByMeta };
}

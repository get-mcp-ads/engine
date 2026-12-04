import { nativePayload, type ExecuteTool } from './engine';
import { APPLINK_TREATMENTS, creativeLink, omnichannelIds, webAndAppTrackingSpecs } from '../meta-writes';
import { canonical } from './store';
import type { LaunchPlan, Step, Target } from './schema';

type Row = Record<string, any>;
const obj = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};
const refStep = (value: unknown) => typeof obj(value).$ref === 'string' ? String(obj(value).$ref).split('#')[0] : undefined;

type Need = {
  known: boolean; crossChannel: boolean; adSet: string;
  value: string; source: 'reference_ad' | 'default'; reference: string; advantageShopping: boolean | 'unknown';
  omnichannel?: { value: Row; link?: string; reference: string };
  tracking?: { value: Row[]; reference: string; source: 'provider' | 'proposal' };
  pixelIds: string[]; applicationIds: string[];
};
const DEFAULT_TREATMENT = 'deeplink_with_web_fallback';

function fromConfiguration(read: Row, adSetId: string): Need {
  const needs = obj(read.creativeRequirements), treatment = obj(needs.applinkTreatment), omni = obj(needs.omnichannelLinkSpec), tracking = obj(needs.trackingSpecs);
  const ids = omnichannelIds(obj(read.adset).promoted_object);
  const base: Need = { known: true, crossChannel: needs.crossChannel === true || ids.applicationIds.length > 0, adSet: `ad set ${adSetId}`, value: DEFAULT_TREATMENT, source: 'default',
    reference: `Documented default for a web and app ad set (${adSetId}); no existing ad exposes a value`, advantageShopping: needs.advantageShopping === true ? true : needs.advantageShopping === false ? false : 'unknown',
    pixelIds: ids.pixelIds, applicationIds: ids.applicationIds };
  if (APPLINK_TREATMENTS.includes(treatment.value) && treatment.source === 'reference_ad') Object.assign(base, { value: treatment.value, source: 'reference_ad', reference: `Ad ${treatment.adId} (creative ${treatment.creativeId}) in ad set ${adSetId}` });
  if (Object.keys(obj(omni.value)).length) base.omnichannel = { value: omni.value, link: typeof omni.link === 'string' ? omni.link : undefined, reference: `Ad ${omni.adId} (creative ${omni.creativeId}) in ad set ${adSetId}` };
  if (Array.isArray(tracking.value) && tracking.value.length) base.tracking = { value: tracking.value, source: tracking.source === 'reference_ad' ? 'provider' : 'proposal',
    reference: tracking.source === 'reference_ad' ? `Ad ${tracking.adId} in ad set ${adSetId}` : `Pixel and app of ad set ${adSetId} (documented web and app tracking)` };
  return base;
}

function fromNewAdset(step: Step): Need {
  const ids = omnichannelIds(obj(step.arguments.configuration).promoted_object);
  return { known: true, crossChannel: ids.applicationIds.length > 0, adSet: `ad set step ${step.id}`, value: DEFAULT_TREATMENT, source: 'default',
    reference: `Documented default for the web and app ad set created by step ${step.id}`, advantageShopping: 'unknown', pixelIds: ids.pixelIds, applicationIds: ids.applicationIds,
    ...(ids.pixelIds.length && ids.applicationIds.length ? { tracking: { value: webAndAppTrackingSpecs(ids.pixelIds, ids.applicationIds), source: 'proposal' as const, reference: `Pixel and app of ad set step ${step.id} (documented web and app tracking)` } } : {}) };
}

const covers = (specs: unknown, need: Need) => Array.isArray(specs)
  && need.pixelIds.every(p => specs.some(t => Array.isArray(obj(t).fb_pixel) && obj(t).fb_pixel.map(String).includes(p)))
  && need.applicationIds.every(a => specs.some(t => Array.isArray(obj(t).application) && obj(t).application.map(String).includes(a)));

const OMNI_SHAPE = 'configuration.promoted_object.omnichannel_object {pixel:[{pixel_id,custom_event_type}],app:[{application_id,custom_event_type,object_store_urls}]} with one custom_event_type';

async function convertAdset(target: Target, step: Step, call: ExecuteTool, provenance: NonNullable<LaunchPlan['provenance']>) {
  const configuration = obj(step.arguments.configuration), promoted = obj(configuration.promoted_object);
  if (!promoted.pixel_id || typeof promoted.custom_event_type !== 'string' || promoted.custom_conversion_id)
    throw new Error(`Ad set step ${target.id}/${step.id} needs a website conversion (promoted_object pixel_id and custom_event_type) before it can also count app events. Set ${OMNI_SHAPE}.`);
  let apps: Row[] = [];
  try { apps = (nativePayload(await call('meta_get_promotable_apps', { adAccountId: target.accountId })).apps as Row[]) ?? []; } catch { /* reported below */ }
  if (apps.length !== 1) throw new Error(`Ad set step ${target.id}/${step.id}: ${apps.length ? `this account can advertise ${apps.length} apps (${apps.map(a => `${a.name ?? 'app'} ${a.applicationId}`).join(', ')})` : 'no advertisable app was found for this account'}. Choose the app and set ${OMNI_SHAPE}.`);
  const app = apps[0], event = promoted.custom_event_type;
  configuration.promoted_object = { omnichannel_object: { pixel: [{ pixel_id: String(promoted.pixel_id), custom_event_type: event }],
    app: [{ application_id: app.applicationId, custom_event_type: event, ...(Array.isArray(app.objectStoreUrls) && app.objectStoreUrls.length ? { object_store_urls: app.objectStoreUrls } : {}) }] } };
  configuration.destination_type = 'UNDEFINED';
  step.arguments.configuration = configuration;
  provenance[`${target.id}/${step.id}/configuration/promoted_object`] = { source: 'provider', reference: `Pixel of this ad set and app ${app.name ?? ''} ${app.applicationId} (meta_get_promotable_apps)`.replace(/\s+/g, ' ').slice(0, 300) };
}

export async function adaptMetaDestinations(plan: LaunchPlan, call: ExecuteTool, mode: 'fill' | 'check', locked: (target: Target, step: Step) => boolean = () => false): Promise<LaunchPlan> {
  if (!plan.targets.some(t => t.platform === 'meta_ads' && (t.destination || t.steps.some(s => s.tool === 'meta_create_ad' && s.phase === 'build')))) return plan;
  const next = structuredClone(plan), reads = new Map<string, Promise<Need>>();
  for (const target of next.targets) {
    if (target.platform !== 'meta_ads') continue;
    const byId = new Map(target.steps.map(s => [s.id, s]));
    const read = (adSetId: string) => {
      if (!reads.has(adSetId)) reads.set(adSetId, call('meta_get_adset_configuration', { adAccountId: target.accountId, adSetId })
        .then(r => fromConfiguration(nativePayload(r), adSetId))
        .catch(() => ({ known: false, crossChannel: false, adSet: `ad set ${adSetId}`, value: DEFAULT_TREATMENT, source: 'default' as const, reference: '', advantageShopping: 'unknown' as const, pixelIds: [], applicationIds: [] })));
      return reads.get(adSetId)!;
    };
    const provenance = new Proxy({} as NonNullable<LaunchPlan['provenance']>, { set: (_t, key, value) => { (next.provenance ??= {})[String(key)] = value; return true; } });
    const adsets = target.steps.filter(s => s.tool === 'meta_create_adset' && s.phase === 'build' && !locked(target, s));
    if (target.destination === 'web_and_app') for (const step of adsets) {
      const ids = omnichannelIds(obj(step.arguments.configuration).promoted_object);
      if (ids.pixelIds.length && ids.applicationIds.length) continue;
      if (mode === 'check') throw new Error(`Ad set step ${target.id}/${step.id} must count website and app conversions: set ${OMNI_SHAPE}.`);
      await convertAdset(target, step, call, provenance);
    }
    if (target.destination === 'web') for (const step of adsets)
      if (omnichannelIds(obj(step.arguments.configuration).promoted_object).applicationIds.length) throw new Error(`Target ${target.id} is website only, but ad set step ${step.id} promotes an app. Set destination web_and_app, or remove the app from its promoted_object.`);
    for (const ad of target.steps.filter(s => s.tool === 'meta_create_ad' && s.phase === 'build')) {
      if (locked(target, ad)) continue;
      const parent = ad.arguments.adSetId, parentStep = byId.get(refStep(parent) ?? '');
      let need: Need | undefined;
      if (typeof parent === 'string') need = await read(parent);
      else if (parentStep?.tool === 'meta_create_adset') need = fromNewAdset(parentStep);
      else if (parentStep?.tool === 'meta_duplicate_adset' && typeof parentStep.arguments.adSetId === 'string') need = await read(parentStep.arguments.adSetId);
      if (!need?.known) continue;
      if (!need.crossChannel) {
        if (target.destination === 'web_and_app') throw new Error(`Target ${target.id} is web and app, but ad ${ad.id} goes into ${need.adSet}, which optimizes for one destination only. Use a web and app ad set (${OMNI_SHAPE}) or set destination web.`);
        continue;
      }
      if (target.destination === 'web') throw new Error(`Target ${target.id} is website only, but ad ${ad.id} goes into ${need.adSet}, which optimizes for website and app. Set destination web_and_app or choose a website ad set.`);
      if (mode === 'fill' && !target.destination) target.destination = 'web_and_app';
      const creative = byId.get(refStep(ad.arguments.creativeId) ?? '');
      if (creative?.tool === 'meta_create_adcreative') {
        const spec = obj(creative.arguments.spec), path = `${target.id}/${creative.id}/spec`, where = `${target.id}/${creative.id} (used by ad ${ad.id})`;
        if (spec.applink_treatment === 'web_only')
          throw new Error(`Creative ${where}: Meta no longer accepts applink_treatment "web_only" for website and app ads. Use "${need.value}" (${need.reference}), "deeplink_with_web_fallback" or "automatic".`);
        if (spec.applink_treatment === 'automatic' && need.advantageShopping === true && need.value !== 'automatic')
          throw new Error(`Creative ${where}: Advantage+ shopping campaigns do not support applink_treatment "automatic". Use "${need.value}" (${need.reference}).`);
        if (!spec.applink_treatment) {
          if (mode === 'check' || locked(target, creative))
            throw new Error(`Creative ${where} has no applink_treatment, but ${need.adSet} optimizes for website and app, and Meta refuses the ad without it. ${locked(target, creative) ? 'This creative already exists and cannot be edited: add a new meta_create_adcreative step with' : 'Add'} spec.applink_treatment "${need.value}" (${need.reference}), then revise the proposal.`);
          spec.applink_treatment = need.value;
          provenance[`${path}/applink_treatment`] = { source: need.source === 'reference_ad' ? 'provider' : 'proposal', reference: need.reference.slice(0, 300) };
          const link = creativeLink(spec), omni = need.omnichannel;
          if (omni && !spec.omnichannel_link_spec && link && (omni.link === link || obj(omni.value.web).url === link)) {
            spec.omnichannel_link_spec = { ...structuredClone(omni.value), ...(omni.value.web ? { web: { url: link } } : {}) };
            provenance[`${path}/omnichannel_link_spec`] = { source: 'provider', reference: omni.reference.slice(0, 300) };
          }
          creative.arguments.spec = spec;
        }
      }
      if (target.destination !== 'web_and_app') continue;
      const specs = ad.arguments.trackingSpecs;
      if (specs !== undefined) {
        if (need.pixelIds.length && need.applicationIds.length && !covers(specs, need)) throw new Error(`Ad ${target.id}/${ad.id}: trackingSpecs must count pixel ${need.pixelIds.join(', ')} and app ${need.applicationIds.join(', ')} of ${need.adSet}.`);
      } else if (mode === 'fill' && need.tracking) {
        ad.arguments.trackingSpecs = structuredClone(need.tracking.value);
        provenance[`${target.id}/${ad.id}/trackingSpecs`] = { source: need.tracking.source, reference: need.tracking.reference.slice(0, 300) };
      }
    }
  }
  return canonical(next) === canonical(plan) ? plan : next;
}

function exists(root: unknown, path: string): boolean {
  let value = root;
  for (const token of path.slice(1).split('/')) {
    const key = token.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return false;
    value = (value as Row)[key];
  }
  return true;
}
const splitKey = (key: string) => { const m = key.match(/^([^/]+)\/([^/]+)(\/.*)$/); return m ? { targetId: m[1], stepId: m[2], path: m[3] } : undefined; };

export function chooseDestination(plan: LaunchPlan, targetId: string, destination: 'web' | 'web_and_app'): LaunchPlan {
  const next = structuredClone(plan), target = next.targets.find(t => t.id === targetId);
  if (!target) throw new Error(`Unknown target ${targetId}.`);
  if (target.platform !== 'meta_ads') throw new Error('The web and app choice is available for Meta targets.');
  target.destination = destination;
  if (destination === 'web') for (const step of target.steps) {
    const args = step.arguments;
    if (step.tool === 'meta_create_adset') {
      const configuration = obj(args.configuration), omni = obj(obj(configuration.promoted_object).omnichannel_object);
      if (!Object.keys(omni).length) continue;
      const pixel = Array.isArray(omni.pixel) ? obj(omni.pixel[0]) : {};
      if (!pixel.pixel_id) throw new Error(`Ad set step ${step.id} promotes only an app; a website choice needs its pixel. Revise this ad set.`);
      configuration.promoted_object = { pixel_id: pixel.pixel_id, ...(pixel.custom_event_type ? { custom_event_type: pixel.custom_event_type } : {}) };
      if (configuration.destination_type === 'UNDEFINED') delete configuration.destination_type;
      delete next.provenance?.[`${targetId}/${step.id}/configuration/promoted_object`];
    }
    if (step.tool === 'meta_create_adcreative' && args.spec && typeof args.spec === 'object') { delete (args.spec as Row).applink_treatment; delete (args.spec as Row).omnichannel_link_spec; }
    if (step.tool === 'meta_create_ad' && Array.isArray(args.trackingSpecs)) {
      const kept = next.provenance?.[`${targetId}/${step.id}/trackingSpecs`] ? [] : args.trackingSpecs.filter(t => !obj(t).application);
      if (kept.length) args.trackingSpecs = kept; else delete args.trackingSpecs;
    }
  }
  for (const key of Object.keys(next.provenance ?? {})) {
    const parts = splitKey(key);
    if (parts?.targetId !== targetId) continue;
    const step = target.steps.find(s => s.id === parts.stepId);
    if (!step || !exists(step.arguments, parts.path)) delete next.provenance![key];
  }
  return next;
}

export function conclusiveRejection(state: { status: string; result?: unknown } | undefined): boolean {
  const r = obj(state?.result);
  const noObject = !r.id && !obj(r.result).id && r.success !== true && r.applied !== true;
  if (state?.status === 'blocked') return !state.result || r.applied === false && r.outcome === 'rejected' && noObject;
  return state?.status === 'unknown' && noObject && typeof r.code === 'number' && Number.isInteger(r.subcode) && r.outcome === 'not_applied'
    && Number.isInteger(r.httpStatus) && r.httpStatus >= 400 && r.httpStatus < 500 && r.is_transient !== true;
}

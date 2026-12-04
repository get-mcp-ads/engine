import { validateSnapSettings, validateSnapSquad, validateSnapCreative } from '../sources/snapchat_ads/validation';
import type { Asset, LaunchPlan, Step, Target } from './schema';
import { assetsForStep } from './creative-groups';

export function snapDeliveryWarnings(receipt: unknown): string[] {
  if (!receipt || typeof receipt !== 'object') return [];
  const root = receipt as Record<string, any>;
  const envelopes = [root, root.result].filter(v => v && typeof v === 'object');
  const messages: Record<string, string> = {
    INVALID_START_TIME_AFTER_END_TIME: 'Snap reported a conflicting effective schedule. Review the start and end dates before activation.',
    INVALID_END_TIME: 'Snap reported an end date in the past. Review the schedule before activation.',
    INVALID_EFFECTIVE_END_TIME: 'Snap reported an expired effective schedule. Review this object and its parents before activation.',
  };
  return [...new Set(envelopes.flatMap(envelope => ['campaign', 'adsquad', 'ad'].flatMap(kind => {
    const entries = envelope[kind + 's'];
    if (!Array.isArray(entries)) return [];
    return entries.flatMap(entry => {
      const statuses = entry?.[kind]?.delivery_status;
      return Array.isArray(statuses) ? statuses.filter(code => Object.hasOwn(messages, code)).map(code => messages[code]) : [];
    });
  })))];
}

const SIZED_MEDIA_PATHS = ['/spec/top_snap_media_id', '/spec/preview_properties/preview_media_id'];

export function snapSizedAssetIds(plan: LaunchPlan): Set<string> {
  const ids = new Set<string>();
  for (const target of plan.targets) if (target.platform === 'snapchat_ads') for (const step of target.steps) {
    if (step.tool !== 'snapchat_create_creative') continue;
    for (const path of SIZED_MEDIA_PATHS)
      if (path.slice(1).split('/').reduce<any>((v, key) => v?.[key], step.arguments) !== undefined)
        for (const id of assetsForStep(target, step, new Set(), path)) ids.add(id);
  }
  return ids;
}

function validateSnapMedia(plan: LaunchPlan, target: Target, step: Step) {
  if (step.tool !== 'snapchat_create_creative') return;
  const spec = step.arguments.spec as Record<string, any> | undefined;
  const assets = (path: string) => assetsForStep(target, step, new Set(), path).map(id => plan.assets.find(a => a.id === id)).filter((a): a is Asset => Boolean(a));
  if (spec?.top_snap_media_id) for (const asset of assets('/spec/top_snap_media_id')) {
    const size = asset.frozen?.dimensions ?? asset.nativeVerified;
    if (size?.width && size.height && Math.abs(size.width / size.height - 9 / 16) > 0.01)
      throw new Error(`Snapchat Top Snap media must be 9:16 (1080x1920); ${asset.name} is ${size.width}x${size.height}. Snap refuses other ratios and does not crop them. Supply a 9:16 original.`);
  }
  if (spec?.preview_properties?.preview_media_id) for (const asset of assets('/spec/preview_properties/preview_media_id')) {
    const size = asset.frozen?.dimensions ?? asset.nativeVerified;
    if (asset.mimeType !== 'image/png' || size?.width && size.height && Math.abs(size.width / size.height - 3 / 5) > 0.01)
      throw new Error(`A Snapchat Story preview image must be a 3:5 PNG of at least 360x600; ${asset.name} is ${asset.mimeType}${size?.width ? ` ${size.width}x${size.height}` : ''}.`);
  }
}

export function validateSnapLaunchStep(target: Target, step: Step, args: Record<string, any>, plan?: LaunchPlan) {
  if (plan) validateSnapMedia(plan, target, step);
  const kind = /^snapchat_(?:create|update)_(campaign|adsquad|creative|ad|interaction_zone)$/.exec(step.tool)?.[1];
  if (kind && args.spec) validateSnapSettings(kind, args.spec);
  if (kind === 'creative' && args.spec) validateSnapCreative(args.spec, step.tool === 'snapchat_create_creative');
  if (step.tool === 'snapchat_create_adsquad') {
    const ref = step.arguments.parentId as { $ref?: string } | undefined;
    const parent = ref?.$ref ? target.steps.find(s => s.id === ref.$ref?.split('#')[0]) : undefined;
    if (parent?.tool === 'snapchat_create_campaign') validateSnapSquad(args.spec, parent.arguments.spec as Record<string, any>);
  }
  if (args.spec?.dynamic_render_properties || args.spec?.product_properties?.product_set_id)
    throw new Error('Dynamic catalog creatives are excluded. Use an explicit image/video cover and Collection tiles.');
}

import { nativePayload, type ExecuteTool } from './engine';
import { MediaError } from './errors';
import type { LaunchPlan, Step, Target } from './schema';

type Row = Record<string, any>;
const obj = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === 'object') : [];
const dataOf = (r: Row) => { const d = obj(r.data); return Object.keys(obj(d.data)).length ? obj(d.data) : d; };
const refStep = (v: unknown) => typeof obj(v).$ref === 'string' ? String(obj(v).$ref).split('#')[0] : undefined;
const short = (values: string[]) => values.length > 12 ? `${values.slice(0, 12).join(', ')} and ${values.length - 12} more` : values.join(', ');

const GROUP_TOOLS = /^tiktok_(create_adgroup|update_adgroup_configuration|create_smart_plus_adgroup|update_smart_plus_adgroup)$/;

export async function checkTikTokLocations(plan: LaunchPlan, call: ExecuteTool, locked: (target: Target, step: Step) => boolean = () => false) {
  const breaches: string[] = [];
  for (const target of plan.targets) {
    if (target.platform !== 'tiktok_ads') continue;
    const catalogues = new Map<string, Promise<{ ids: Set<string>; codes: Map<string, string> } | null>>(), contexts = new Map<string, Promise<Row | null>>();
    const offered = (parameters: Row) => {
      const key = JSON.stringify(parameters);
      if (!catalogues.has(key)) catalogues.set(key, call('tiktok_get_targeting_catalog', { catalog: 'locations', advertiserId: target.accountId, parameters })
        .then(r => { const list = rows(dataOf(nativePayload(r)).region_info); return list.length ? { ids: new Set(list.map(x => String(x.location_id))), codes: new Map(list.filter(x => x.level === 'COUNTRY' && typeof x.region_code === 'string').map(x => [String(x.region_code).toUpperCase(), String(x.location_id)] as [string, string])) } : null; })
        .catch(() => null));
      return catalogues.get(key)!;
    };
    const context = (level: 'campaign' | 'adgroup', entityId: string, smartPlus: boolean) => {
      const key = `${level}/${entityId}/${smartPlus}`;
      if (!contexts.has(key)) contexts.set(key, call('tiktok_get_write_context', { advertiserId: target.accountId, level, entityId, smartPlus })
        .then(r => { const p = nativePayload(r); return p.entity ? p as Row : null; }).catch(() => null));
      return contexts.get(key)!;
    };
    for (const step of target.steps) {
      if (step.phase !== 'build' || !GROUP_TOOLS.test(step.tool) || locked(target, step)) continue;
      const smart = step.tool.includes('smart_plus'), create = step.tool.includes('create');
      const config = obj(step.arguments.configuration);
      const ids = (smart ? obj(config.targeting_spec).location_ids : config.location_ids) as unknown;
      if (!Array.isArray(ids) || !ids.length || ids.some(v => typeof v !== 'string')) continue;
      let group: Row = config, campaign: Row | undefined;
      const parent = config.campaign_id;
      if (refStep(parent)) campaign = obj(target.steps.find(s => s.id === refStep(parent))?.arguments.configuration);
      else if (typeof parent === 'string') campaign = obj((await context('campaign', parent, smart))?.entity);
      else if (!create && typeof config.adgroup_id === 'string') {
        const saved = await context('adgroup', config.adgroup_id, smart);
        if (saved) { group = { ...obj(saved.entity), ...config }; campaign = obj(obj(saved.parents).campaign); }
      }
      const objective = campaign?.objective_type;
      if (typeof objective !== 'string' || !objective) continue;
      const placements = group.placement_type === 'PLACEMENT_TYPE_NORMAL' && Array.isArray(group.placements) && group.placements.length ? group.placements as string[] : ['PLACEMENT_TIKTOK'];
      const os = smart ? obj(group.targeting_spec).operating_systems : group.operating_systems;
      const parameters: Row = {
        placements, objective_type: objective,
        ...(objective === 'APP_PROMOTION' && campaign?.app_promotion_type ? { app_promotion_type: campaign.app_promotion_type } : {}),
        ...(campaign?.is_search_campaign === true ? { search_campaign_enabled: true } : {}),
        ...(typeof group.promotion_type === 'string' ? { promotion_type: group.promotion_type } : {}),
        ...(objective === 'LEAD_GENERATION' && typeof group.promotion_target_type === 'string' ? { promotion_target_type: group.promotion_target_type } : {}),
        ...(objective === 'PRODUCT_SALES' && typeof group.shopping_ads_type === 'string' ? { shopping_ads_type: group.shopping_ads_type } : {}),
        ...(Array.isArray(os) && os.length === 1 ? { operating_system: os[0] } : {}),
      };
      const countries = await offered({ ...parameters, level_range: 'TO_COUNTRY' });
      const native = (ids as string[]).map(v => /^[A-Za-z]{2}$/.test(v) ? countries?.codes.get(v.toUpperCase()) ?? v : v);
      if (native.some((v, i) => v !== (ids as string[])[i])) { if (smart) obj(config.targeting_spec).location_ids = native; else config.location_ids = native; }
      const wanted = [...new Set(native)];
      let missing = countries ? wanted.filter(id => !countries.ids.has(id)) : wanted;
      if (missing.length) {
        const all = await offered({ ...parameters, level_range: 'ALL' });
        if (!all) { if (!countries) continue; } else missing = missing.filter(id => !all.ids.has(id));
      }
      if (!missing.length) continue;
      const name = typeof config.adgroup_name === 'string' && config.adgroup_name.trim() ? `"${config.adgroup_name.trim()}"` : `"${step.label}"`;
      breaches.push(`TikTok ad group ${name} (${target.id}/${step.id}) targets ${missing.length} of its ${wanted.length} locations that TikTok does not offer this ad account for ${objective} on ${placements.join(', ')}: ${short(missing)}. Remove them from this ad group before approval (TikTok refuses the ad group otherwise), or reach them from another platform or ad account; tiktok_get_targeting_catalog (catalog locations, objective_type ${objective}, placements ${JSON.stringify(placements)}) lists the locations this account may target.`);
    }
  }
  if (breaches.length) throw new MediaError('TIKTOK_LOCATIONS_NOT_OFFERED', `${breaches.join(' ')} Nothing was prepared.`);
}

import type { LaunchPlan, Step, Target } from './schema';

type Row = Record<string, unknown>;
const obj = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};
const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const refStep = (v: unknown) => typeof obj(v).$ref === 'string' ? String(obj(v).$ref).split('#')[0] : undefined;

const NON_DISCRIMINATION = new Set(['HOUSING', 'EMPLOYMENT', 'CREDIT', 'FINANCIAL_PRODUCTS_SERVICES']);
const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);

export function metaSpecialCategoryNotes(plan: LaunchPlan, locked: (target: Target, step: Step) => boolean = () => false): string[] {
  const notes: string[] = [];
  if (plan.intent === 'pause') return notes;
  for (const target of plan.targets) {
    if (target.platform !== 'meta_ads') continue;
    for (const campaign of target.steps) {
      if (campaign.phase === 'activate' || campaign.tool !== 'meta_create_campaign' || locked(target, campaign)) continue;
      const categories = strings(campaign.arguments.specialAdCategories).filter(c => c !== 'NONE');
      if (!categories.length) continue;
      const name = typeof campaign.arguments.name === 'string' && campaign.arguments.name.trim() ? `"${campaign.arguments.name.trim()}"` : `"${campaign.label}"`;
      const countries = new Set(strings(campaign.arguments.specialAdCategoryCountry));
      for (const group of target.steps) if (group.tool === 'meta_create_adset' && refStep(group.arguments.campaignId) === campaign.id)
        for (const c of strings(obj(obj(obj(group.arguments.configuration).targeting).geo_locations).countries)) countries.add(c);
      const declared = categories.filter(c => NON_DISCRIMINATION.has(c));
      if (declared.length)
        notes.push(`${target.id}: campaign ${name} declares the special ad categor${declared.length > 1 ? 'ies' : 'y'} ${declared.join(', ')}. Meta requires the advertiser to accept its non-discrimination policy certification in Business settings before these ads run, and the API does not say whether it was accepted, so Get MCP Ads cannot check it before approval. If Meta refuses the campaign for it at publish (Certification Required), accept the certification, then retry that step with retry_campaign_launch_step: nothing else is created again.`);
      if (categories.includes('ISSUES_ELECTIONS_POLITICS')) {
        const eu = [...countries].filter(c => EU.has(c));
        notes.push(`${target.id}: campaign ${name} declares ads about social issues, elections or politics. Meta runs them only after the person running the ads is authorised for them and the Page carries a "Paid for by" disclaimer; neither is readable through the API, so Get MCP Ads cannot check them before approval.${eu.length ? ` Meta also announced it stopped serving these ads in the European Union from October 2025, and this campaign targets ${eu.join(', ')}.` : ''} If Meta refuses at publish, fix the authorisation, then retry that step with retry_campaign_launch_step.`);
      }
      if (categories.includes('ONLINE_GAMBLING_AND_GAMING'))
        notes.push(`${target.id}: campaign ${name} declares online gambling and gaming. Meta runs these ads only with its prior written permission for the advertiser, which the API does not expose; Get MCP Ads cannot check it before approval.`);
    }
  }
  return notes;
}

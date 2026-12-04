import { MediaError } from './errors';
import type { LaunchPlan, Step, Target } from './schema';

const GROUP_TOOLS = /^tiktok_(create_adgroup|update_adgroup_configuration|create_smart_plus_adgroup|update_smart_plus_adgroup)$/;
const DAILY_MINIMUM: Record<string, number> = { USD: 20, EUR: 20 };

export function checkTikTokBudgets(plan: LaunchPlan, locked: (target: Target, step: Step) => boolean = () => false) {
  const breaches: string[] = [];
  for (const target of plan.targets) {
    const minimum = DAILY_MINIMUM[target.currency];
    if (target.platform !== 'tiktok_ads' || minimum == null) continue;
    for (const step of target.steps) {
      if (step.phase !== 'build' || !GROUP_TOOLS.test(step.tool) || locked(target, step)) continue;
      const config = (step.arguments.configuration ?? {}) as Record<string, unknown>;
      const budget = typeof config.budget === 'number' ? config.budget : typeof config.budget === 'string' && config.budget.trim() ? Number(config.budget) : NaN;
      const mode = config.budget_mode;
      if (!Number.isFinite(budget) || (mode != null && mode !== 'BUDGET_MODE_DAY' && mode !== 'BUDGET_MODE_DYNAMIC_DAILY_BUDGET')) continue;
      if (budget >= minimum) continue;
      const name = typeof config.adgroup_name === 'string' && config.adgroup_name.trim() ? config.adgroup_name.trim() : step.label;
      breaches.push(`TikTok ad group "${name}" (${target.id}/${step.id}) has a daily budget of ${budget} ${target.currency}; TikTok requires at least ${minimum} ${target.currency} a day per ad group and refuses it at creation. Raise it to ${minimum} or more, or use a lifetime budget, before approval.`);
    }
  }
  if (breaches.length) throw new MediaError('TIKTOK_BUDGET_BELOW_MINIMUM', `${breaches.join(' ')} Nothing was prepared.`);
}

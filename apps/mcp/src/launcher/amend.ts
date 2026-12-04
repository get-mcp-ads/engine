import { conclusiveRejection } from './meta-destination';
import { launchAdCount } from './ad-count';
import { assetsForStep } from './creative-groups';
import { canonical } from './store';
import { stepKey, type Asset, type Launch, type LaunchPlan, type StepState } from './schema';

export function mediaIdentity({ name: _name, ...identity }: Asset) { return canonical(identity); }

export const createdObjects = (launch: Pick<Launch, 'steps'>) => Object.values(launch.steps).some(s => s.status === 'succeeded');

export function amendSteps(launch: Launch, plan: LaunchPlan): Record<string, StepState> {
  if (launch.cancelledAt) throw new Error('This launch was cancelled. Existing native results remain available.');
  if (!launch.approvedAt && !createdObjects(launch)) throw new Error('Only an approved, open launch can be amended after a refusal.');
  const checks = new Set(launch.plan.targets.flatMap(t => t.steps.filter(s => s.phase === 'check').map(s => stepKey(t, s))));
  const states = Object.entries(launch.steps);
  if (states.some(([, s]) => s.status === 'running')) throw new Error('A step is still running. Reopen this launch when it has finished.');
  const unsafe = states.filter(([key, s]) => !['succeeded', 'pending', 'waiting'].includes(s.status) && !conclusiveRejection(s) && !checks.has(key));
  if (unsafe.length) throw new Error(`Step ${unsafe[0][0]} has an uncertain outcome. Reconcile it first; an approved launch is only amended when every unfinished step provably created nothing.`);
  if (launch.approvedAt && !states.some(([key, s]) => s.status !== 'succeeded' && (conclusiveRejection(s) || checks.has(key))))
    throw new Error('An approved proposal is immutable. Prepare a new edit/pause/activation proposal using the saved entity IDs.');
  if (plan.intent !== launch.plan.intent || plan.activate !== launch.plan.activate) throw new Error('An amendment keeps the approved intent and activation choice.');
  if (launchAdCount({ ...launch, plan }) > launchAdCount(launch)) throw new Error('An amendment cannot add ads beyond the approved proposal.');
  const steps: Record<string, StepState> = {};
  for (const target of launch.plan.targets) {
    const next = plan.targets.find(t => t.id === target.id);
    for (const step of target.steps) {
      const state = launch.steps[stepKey(target, step)];
      if (state?.status !== 'succeeded') continue;
      const kept = next?.steps.find(s => s.id === step.id);
      if (!next || next.platform !== target.platform || next.accountId !== target.accountId || next.currency !== target.currency
        || !kept || canonical({ tool: kept.tool, phase: kept.phase, arguments: kept.arguments, ready: kept.ready }) !== canonical({ tool: step.tool, phase: step.phase, arguments: step.arguments, ready: step.ready }))
        throw new Error(`Step ${target.id}/${step.id} already created its object. Keep it exactly as approved; add a new step instead of changing it.`);
      for (const id of new Set(assetsForStep(target, step))) {
        const original = launch.plan.assets.find(a => a.id === id), replacement = plan.assets.find(a => a.id === id);
        if (!original || !replacement || mediaIdentity(original) !== mediaIdentity(replacement))
          throw new Error(`Asset ${id} was already consumed by step ${target.id}/${step.id}. Keep its approved media; use a new asset ID and new upload/creative steps to change the visual of unfinished ads.`);
      }
    }
  }
  for (const target of plan.targets) for (const step of target.steps) {
    const key = stepKey(target, step), prior = launch.steps[key];
    const original = launch.plan.targets.find(t => t.id === target.id)?.steps.find(s => s.id === step.id);
    if (prior?.status === 'succeeded' && original) { steps[key] = prior; continue; }
    steps[key] = prior && prior.status !== 'pending' && prior.status !== 'waiting'
      ? { status: 'pending', superseded: { status: prior.status, attempt: prior.attempt, error: prior.error, result: prior.result, revision: launch.revision } }
      : { status: 'pending' };
  }
  return steps;
}


import { nativePayload, type ExecuteTool } from './engine';
import { MediaError } from './errors';
import type { LaunchPlan, Step, Target } from './schema';
import { unfundedInstrument } from '../sources/x_ads/tools';

type Row = Record<string, any>;
const PROMOTABLE_PAGES = 5;

export async function checkXAccounts(plan: LaunchPlan, call: ExecuteTool, locked: (target: Target, step: Step) => boolean = () => false): Promise<string[]> {
  const notes: string[] = [], refusals: string[] = [];
  if (plan.intent === 'pause') return notes;
  for (const target of plan.targets) {
    if (target.platform !== 'x_ads') continue;
    let account: Row | undefined;
    try { account = ((nativePayload(await call('x_ads_list_ads_accounts', { account_ids: target.accountId })).data as Row[]) ?? []).find(a => a?.id === target.accountId); } catch { account = undefined; }
    const status = typeof account?.approval_status === 'string' ? account.approval_status : undefined;
    if (status && status !== 'ACCEPTED')
      notes.push(`${target.id}: X lists ads account ${target.accountId} as ${status}. X creates the paused campaigns, groups and posts but holds their delivery until it approves the account (Ads Manager shows why, for example a pending Premium verification of the advertiser), so activating them will not deliver until then.`);

    const billed = target.steps.filter(s => ['x_ads_create_campaign', 'x_ads_update_campaign'].includes(s.tool) && !locked(target, s) && typeof s.arguments.funding_instrument_id === 'string');
    const instruments = billed.length ? await fundingInstruments(target.accountId, call) : undefined;
    if (instruments) for (const id of [...new Set(billed.map(s => String(s.arguments.funding_instrument_id)))]) {
      const steps = billed.filter(s => s.arguments.funding_instrument_id === id).map(s => `step "${s.label}"`).join(', ');
      const instrument = instruments.get(id);
      if (!instrument) refusals.push(`${target.id}: ${steps} bills to funding instrument ${id}, which X ads account ${target.accountId} does not list. It lists ${[...instruments.keys()].join(', ') || 'none'}; read them with x_ads_list_funding_instruments.`);
      else if (unfundedInstrument(instrument)) notes.push(`${target.id}: ${steps} bills to funding instrument ${id}, which X describes as "${String(instrument.description)}". X accepts the campaign and may report it servable, but it will not deliver until a card is added to ads account ${target.accountId} in X Ads Manager and the campaign is billed to it.`);
    }

    const posts = target.steps.filter(s => s.tool === 'x_ads_create_ad_post' && !locked(target, s) && typeof s.arguments.as_user_id === 'string');
    const wanted = [...new Set(posts.map(s => String(s.arguments.as_user_id)))];
    if (!wanted.length) continue;
    const users = await promotableUsers(target.accountId, call);
    if (!users) continue;
    const missing = wanted.filter(id => !users.has(id));
    if (missing.length) {
      const allowed = [...users].slice(0, 10).map(([id, u]) => `${id}${u.username ? ` (@${u.username})` : ''}`).join(', ');
      refusals.push(`${target.id}: ${posts.filter(s => missing.includes(String(s.arguments.as_user_id))).map(s => `step "${s.label}"`).join(', ')} posts as ${missing.join(', ')}, which is not a promotable user of X ads account ${target.accountId}. This account can post as ${allowed}. Read them with x_ads_list_promotable_users and set as_user_id to one of them.`);
    }
    for (const id of wanted.filter(id => users.get(id)?.type === 'RETWEETS_ONLY'))
      notes.push(`${target.id}: user ${id} is a RETWEETS_ONLY promotable user of X ads account ${target.accountId}; X may refuse new ad posts in its name.`);
  }
  if (refusals.length) throw new MediaError('X_PROMOTABLE_USER', refusals.join(' '));
  return notes;
}

async function fundingInstruments(accountId: string, call: ExecuteTool) {
  const found = new Map<string, Row>();
  let cursor: string | undefined;
  try {
    for (let page = 0; page < PROMOTABLE_PAGES; page++) {
      const read = nativePayload(await call('x_ads_list_funding_instruments', { account_id: accountId, count: 1000, ...(cursor ? { cursor } : {}) }));
      if (!Array.isArray(read.data)) return undefined;
      for (const f of read.data as Row[]) if (f?.id && !f.deleted) found.set(String(f.id), f);
      if (!read.next_cursor) return found.size ? found : undefined;
      cursor = String(read.next_cursor);
    }
  } catch { return undefined; }
  return undefined;
}

async function promotableUsers(accountId: string, call: ExecuteTool) {
  const users = new Map<string, { type?: string; username?: string }>();
  let cursor: string | undefined;
  try {
    for (let page = 0; page < PROMOTABLE_PAGES; page++) {
      const read = nativePayload(await call('x_ads_list_promotable_users', { account_id: accountId, count: 1000, ...(cursor ? { cursor } : {}) }));
      if (!Array.isArray(read.data)) return undefined;
      for (const u of read.data as Row[]) if (u?.user_id) users.set(String(u.user_id), { type: u.promotable_user_type ?? undefined, username: u.username ?? undefined });
      if (!read.next_cursor) return users.size ? users : undefined;
      cursor = String(read.next_cursor);
    }
  } catch { return undefined; }
  return undefined;
}

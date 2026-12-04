import { z } from 'zod';
import { receiptDifferences } from '../../native-receipt';
import { SnapClient, rows, plural, type Row } from './client';

export function validateSnapSettings(kind: string, item: Row) {
  if (kind === 'interaction_zone' && item.headline != null && !SNAP_CREATIVE_CTAS.WEB_VIEW.includes(item.headline))
    throw new Error('Interaction zone headline is a native Web View CTA code, such as MORE or SHOP_NOW, not free text.');
  for (const field of ['start_time', 'end_time']) {
    if (item[field] != null && !z.string().datetime({ offset: true }).safeParse(item[field]).success)
      throw new Error(`${field} must be an ISO timestamp with a timezone.`);
  }
  if (item.start_time && item.end_time && Date.parse(item.end_time) <= Date.parse(item.start_time))
    throw new Error('end_time must be after start_time.');
  if (kind === 'adsquad' && item.daily_budget_micro != null && item.lifetime_budget_micro != null)
    throw new Error('Choose a daily or lifetime ad squad budget, not both.');
  for (const field of ['daily_budget_micro', 'lifetime_budget_micro', 'lifetime_spend_cap_micro'])
    if (item[field] != null && (!Number.isSafeInteger(item[field]) || item[field] <= 0))
      throw new Error(`${field} must be a positive integer in micro currency.`);
  if (kind === 'campaign' && item.pacing_level === 'CAMPAIGN') {
    if (!item.daily_budget_micro && !item.lifetime_spend_cap_micro)
      throw new Error('Smart Budgets requires an explicit campaign budget.');
    if (!item.shared_properties?.shared_optimization_goal || !item.shared_properties?.shared_ad_squad_bid_strategy)
      throw new Error('Smart Budgets requires shared optimization and bid strategy.');
  }
}

export function validateSnapSquad(item: Row, campaign: Row) {
  if (campaign.pacing_level !== 'CAMPAIGN') {
    if (!item.daily_budget_micro && !item.lifetime_budget_micro)
      throw new Error('An ad squad outside Smart Budgets needs an explicit budget.');
    return;
  }
  if (item.daily_budget_micro != null || item.lifetime_budget_micro != null)
    throw new Error('Smart Budgets controls the campaign budget; omit independent ad squad budgets.');
  const shared = campaign.shared_properties ?? {};
  for (const [native, parent] of Object.entries({ optimization_goal: 'shared_optimization_goal', bid_strategy: 'shared_ad_squad_bid_strategy', conversion_window: 'shared_conversion_window', pixel_id: 'shared_pixel_id' })) {
    if (shared[parent] != null && receiptDifferences(shared[parent], item[native]).length)
      throw new Error(`Ad squad ${native} must match the campaign Smart Budgets setting.`);
  }
}

export async function verifiedSnapWrite(api: SnapClient, kind: string, account: string, expected: Row, result: Row, entityId?: string) {
  const id = entityId ?? rows(result, plural(kind), kind)[0]?.id;
  try {
    if (typeof id !== 'string') throw new Error('Native acknowledgement has no entity ID.');
    const actual = await api.entity(kind, id, account);
    const differences = receiptDifferences(expected, actual);
    return { ...result, applied: true, result, verification: { confirmed: differences.length === 0, method: 'exact_account_scoped_readback', entityId: id, differences } };
  } catch {
    return { ...result, applied: true, result, verification: { confirmed: false, entityId: id, reason: 'Native write acknowledged; readback unavailable. Preserve this receipt and inspect the exact ID before retrying.' } };
  }
}

export const SNAP_CREATIVE_CTAS: Record<string, string[]> = {
  WEB_VIEW: 'APPLY_NOW MORE ORDER_NOW PLAY READ SHOP_NOW SHOW SIGN_UP VIEW WATCH DONATE DOWNLOAD RESPOND BUY_TICKETS SHOWTIMES BOOK_NOW GET_NOW LISTEN TRY VOTE VIEW_MENU PRE_REGISTER PLAY_GAME'.split(' '),
  APP_INSTALL: 'BOOK_NOW DONATE DOWNLOAD GET_NOW INSTALL_NOW ORDER_NOW PLAY SHOP_NOW SIGN_UP TRY USE_APP WATCH VOTE DIRECTIONS PLAY_GAME'.split(' '),
  DEEP_LINK: 'DONATE PLAY SHOP_NOW SIGN_UP USE_APP MORE OPEN_APP TRY WATCH VIEW_PROFILE VOTE DIRECTIONS PRE_REGISTER PLAY_GAME DOWNLOAD'.split(' '),
  LEAD_GENERATION: 'APPLY_NOW MORE BOOK_NOW GET_NOW SIGN_UP TEST_DRIVE REQUEST_APPOINTMENT REQUEST_QUOTE FREE_TRIAL CLAIM_SAMPLE GET_COUPON'.split(' '),
};
export function validateSnapCreative(item: Row, create: boolean) {
  if (create && !z.string().guid().safeParse(item.profile_properties?.profile_id).success)
    throw new Error('A creative requires an authorized public profile: profile_properties.profile_id. Read an existing account creative or select a profile shared with this ad account.');
  const allowed = SNAP_CREATIVE_CTAS[item.type];
  if (item.call_to_action && allowed && !allowed.includes(item.call_to_action))
    throw new Error(`Invalid native ${item.type} call_to_action. Use one of: ${allowed.join(', ')}.`);
}

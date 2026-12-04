import { afterEach, expect, it, vi } from 'vitest';
import { callTool, listTools } from '../src/gateway';
import { encryptToken } from '../src/crypto';
import type { Sql } from '../src/db';
import type { BoundAccount } from '../src/types';

const id = 'adacct_test123';
const owner: BoundAccount = { orgId: 'org', clerkUserId: 'user', plan: 'team', orgCreatedAt: '2026-01-01', dev: true };
const env = { ADS_OPENAI_ENABLED: 'true', TOKEN_ENCRYPTION_KEY: '8'.repeat(64) };
async function database() {
  const row = { platform: 'openai_ads', account_ids: [id], encrypted_access_token: await encryptToken('synthetic-key', env.TOKEN_ENCRYPTION_KEY), encrypted_refresh_token: null, metadata: { openaiAdAccountId: id, currency: 'EUR', timezone: 'Europe/Paris', available: [{ id, label: 'Synthetic', currency: 'EUR' }] } };
  return vi.fn(async (strings: TemplateStringsArray) => strings.join('?').includes('FROM ad_connections') ? [row] : []) as unknown as Sql;
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('keeps the selected account on a native ChatGPT Ads gallery for follow-up trends', async () => {
  const ad = { id: 'ad_image', name: 'Native image', creative: { type: 'chat_card', image_url: 'https://sdmntprsouthcentralus.oaiusercontent.com/files/image.png', title: 'Title', body: 'Copy' } };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [ad], has_more: false }))));
  const result = await callTool('openai_ads_list_ad_creatives', { adAccountId: id }, owner, await database(), env, undefined, { ui: true });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({ platform: 'openai_ads', account_id: id, title: 'ChatGPT Ads creatives', creatives: [{ id: 'ad_image' }] });
});

it('advertises ChatGPT Ads in every shared creative entry point', async () => {
  const tools = await listTools(await database(), owner, undefined, env);
  for (const name of ['get_creative_gallery', 'get_creative_performance', 'get_creative_trends', 'open_daily_trends']) {
    const schema = tools.find(t => t.name === name)?.inputSchema as { properties: { platform: { enum: string[] } } };
    expect(schema.properties.platform.enum, name).toContain('openai_ads');
  }
});

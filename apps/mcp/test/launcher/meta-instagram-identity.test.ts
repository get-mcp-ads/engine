import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../../src/registry';
import { executeLaunch, launchView, type ExecuteTool } from '../../src/launcher/engine';
import { allowedTools, validatePlan } from '../../src/launcher/policy';
import { planSchema, type LaunchPlan } from '../../src/launcher/schema';
import { memoryStore, ref } from './fixtures';

const ACCOUNT = '990000000000001', PAGE = '9900000000000101', PBIA = '17841400000000001';
function plan(): LaunchPlan {
  return planSchema.parse({ title: 'ISO Instagram', brief: 'Paused creative for Instagram placements under the Page identity.', targets: [{ id: 'meta', platform: 'meta_ads', accountId: ACCOUNT, currency: 'EUR', formats: ['image'], steps: [
    { id: 'instagram', label: 'Page-backed Instagram account', tool: 'meta_create_page_backed_instagram_account', arguments: { pageId: PAGE } },
    { id: 'creative', label: 'Instagram creative', tool: 'meta_create_adcreative', arguments: { name: 'ISO Instagram', spec: {
      object_story_spec: { page_id: PAGE, link_data: { image_hash: 'hash', link: 'https://www.example.com', message: 'Get MCP Ads' } },
      instagram_user_id: ref('instagram') } } },
  ] }] });
}

describe('An Instagram identity without an Instagram account in the Launcher', () => {
  let requests: { path: string; method: string; body: URLSearchParams }[];
  let existing: { id: string }[];
  beforeEach(() => {
    requests = []; existing = [{ id: PBIA }];
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any = {}) => {
      const u = new URL(String(url)), method = init.method || 'GET', node = u.pathname.split('/').pop()!;
      requests.push({ path: u.pathname, method, body: new URLSearchParams(init.body) });
      const value = node === PAGE ? { id: PAGE, access_token: 'page-secret' } : node === 'promote_pages' ? { data: [{ id: PAGE }] }
        : node === 'page_backed_instagram_accounts' ? method === 'POST' ? { id: PBIA } : { data: existing }
        : method === 'POST' ? { id: '900' } : { id: node, account_id: ACCOUNT, currency: 'EUR', name: 'ISO Instagram', object_story_spec: { page_id: PAGE, link_data: { image_hash: 'hash' } } };
      if (node === 'page_backed_instagram_accounts' && method === 'POST') existing = [{ id: PBIA }];
      return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());
  const tools = () => collect('meta_ads', { accessToken: 'private-token', apiVersion: 'v26.0' });
  const call: ExecuteTool = async (name, a) => tools().find(t => t.name === name)!.handler(a) as any;
  async function launch() {
    const setup = await memoryStore(plan());
    let current = await setup.store.approve(setup.launch);
    for (let i = 0; i < 3 && launchView(current).needsContinuation; i++) current = (await executeLaunch(current, setup.store, call, { LAUNCHER_MODE: 'production' } as never, async () => {})).launch;
    return current;
  }

  it('is an allowed native step whose ID a creative may reference', () => {
    expect(allowedTools('meta_ads').map(t => t.name)).toContain('meta_create_page_backed_instagram_account');
    expect(() => validatePlan(plan())).not.toThrow();
  });
  it.each([['reuses the existing account', true], ['creates the missing account', false]])('%s, then sends it as the creative instagram_user_id', async (_name, has) => {
    if (!has) existing = [];
    const done = await launch();
    expect(launchView(done).status).toBe('created_paused');
    expect(done.steps['meta/instagram'].result).toMatchObject({ result: { id: PBIA }, verification: { confirmed: true } });
    const posts = requests.filter(q => q.method === 'POST');
    expect(posts.map(q => q.path.split('/').pop())).toEqual(has ? ['adcreatives'] : ['page_backed_instagram_accounts', 'adcreatives']);
    expect(posts.at(-1)!.body.get('instagram_user_id')).toBe(PBIA);
    expect(JSON.stringify(done)).not.toContain('page-secret');
  });
});

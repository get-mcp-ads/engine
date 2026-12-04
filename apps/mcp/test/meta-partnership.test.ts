import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../src/registry';
import { validatePlan } from '../src/launcher/policy';
import { planSchema } from '../src/launcher/schema';
import { bytes, png, ref } from './launcher/fixtures';

const ACCOUNT = '123', BRAND_PAGE = '44', CREATOR_PAGE = '55', CREATOR_IG = '17841400000000001', MEDIA = '18000000000000002';
const run = async (n: string, a: Record<string, unknown>) => JSON.parse((await collect('meta_ads', { accessToken: 'private-token', apiVersion: 'v26.0' }).find(t => t.name === n)!.handler(a) as any).content[0].text);
const story = { page_id: BRAND_PAGE, link_data: { image_hash: 'hash', link: 'https://www.example.com', message: 'Get MCP Ads', call_to_action: { type: 'LEARN_MORE' } } };
let posts: URLSearchParams[];
beforeEach(() => {
  posts = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any = {}) => {
    const node = new URL(String(url)).pathname.split('/').pop()!;
    if ((init.method || 'GET') === 'POST') posts.push(new URLSearchParams(init.body));
    const value = (init.method || 'GET') === 'POST' ? { id: '900' } : { id: node, account_id: ACCOUNT, currency: 'EUR' };
    return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('Meta partnership ad creatives', () => {
  it('creates a new creative with the creator as the other partner', async () => {
    const spec = { object_story_spec: story, facebook_branded_content: { sponsor_page_id: CREATOR_PAGE }, instagram_branded_content: { sponsor_id: CREATOR_IG } };
    const preview = await run('meta_create_adcreative', { adAccountId: ACCOUNT, name: 'ISO partnership', spec });
    expect(preview.payload).toMatchObject({ facebook_branded_content: { sponsor_page_id: CREATOR_PAGE }, instagram_branded_content: { sponsor_id: CREATOR_IG } });
    const created = await run('meta_create_adcreative', { adAccountId: ACCOUNT, name: 'ISO partnership', spec, confirm: true });
    expect(created.applied).toBe(true);
    expect(JSON.parse(posts[0].get('facebook_branded_content')!)).toEqual({ sponsor_page_id: CREATOR_PAGE });
    expect(JSON.parse(posts[0].get('instagram_branded_content')!)).toEqual({ sponsor_id: CREATOR_IG });
  });
  it('boosts a creator Instagram media by its ID or by the creator ad code', async () => {
    for (const source of [{ source_instagram_media_id: MEDIA, branded_content: { ad_format: 1 } }, { branded_content: { instagram_boost_post_access_token: 'creator-ad-code', ad_format: 3 } }]) {
      posts = [];
      const spec = { object_id: BRAND_PAGE, instagram_branded_content: { sponsor_id: CREATOR_IG }, ...source };
      expect((await run('meta_create_adcreative', { adAccountId: ACCOUNT, name: 'ISO creator media', spec, confirm: true })).applied).toBe(true);
      expect(posts[0].get('object_id')).toBe(BRAND_PAGE);
      expect(JSON.parse(posts[0].get('branded_content')!)).toEqual(source.branded_content);
      expect(posts[0].get('object_story_spec')).toBeNull();
    }
  });
  it('boosts a creator Facebook post with the creator ad code alone as source', async () => {
    const spec = { branded_content: { facebook_boost_post_access_token: 'creator-fb-code', ad_format: 1 }, facebook_branded_content: { sponsor_page_id: BRAND_PAGE } };
    expect((await run('meta_create_adcreative', { adAccountId: ACCOUNT, name: 'ISO creator post', spec, confirm: true })).applied).toBe(true);
    expect(JSON.parse(posts[0].get('branded_content')!)).toEqual(spec.branded_content);
    expect(posts[0].get('object_id')).toBeNull();
    expect(posts[0].get('object_story_id')).toBeNull();
  });
  it.each([
    ['a Facebook ad code with another source', { object_story_id: '44_1', branded_content: { facebook_boost_post_access_token: 'code' }, facebook_branded_content: { sponsor_page_id: BRAND_PAGE } }, 'exactly one source'],
    ['a Facebook ad code with a Page object_id', { object_id: BRAND_PAGE, branded_content: { facebook_boost_post_access_token: 'code' }, facebook_branded_content: { sponsor_page_id: BRAND_PAGE } }, 'only used with'],
    ['branded content without the other partner', { object_story_spec: story, branded_content: { ad_format: 1 } }, 'requires the other partner'],
    ['an Instagram media without its Page', { source_instagram_media_id: MEDIA, instagram_branded_content: { sponsor_id: CREATOR_IG } }, 'requires object_id'],
    ['a Page without an Instagram media', { object_story_spec: story, object_id: BRAND_PAGE }, 'only used with'],
    ['two sources', { object_story_spec: story, object_id: BRAND_PAGE, source_instagram_media_id: MEDIA }, 'exactly one source'],
    ['an unknown ad format', { object_id: BRAND_PAGE, source_instagram_media_id: MEDIA, instagram_branded_content: { sponsor_id: CREATOR_IG }, branded_content: { ad_format: 4 } }, ''],
  ])('refuses %s before any request', async (_name, spec, message) => {
    const result = await run('meta_create_adcreative', { adAccountId: ACCOUNT, name: 'ISO', spec, confirm: true });
    expect(result.error).toContain(message);
    expect(posts).toHaveLength(0);
  });
  it('fits a paused Launcher plan: new partnership creative, then its ad', () => {
    const plan = planSchema.parse({ title: 'ISO partnership', brief: 'Partnership ad with a creator, paused.', assets: [{ id: 'hero', name: 'square.png', mimeType: 'image/png', bytesBase64: png }], targets: [{
      id: 'meta', platform: 'meta_ads', accountId: ACCOUNT, currency: 'EUR', formats: ['image'], steps: [
        { id: 'image', label: 'Upload', tool: 'meta_upload_ad_image', arguments: { bytesBase64: bytes } },
        { id: 'creative', label: 'Partnership creative', tool: 'meta_create_adcreative', arguments: { name: 'ISO partnership', spec: { object_story_spec: { ...story, link_data: { ...story.link_data, image_hash: ref('image', '/result/images/*/hash', 'image-hash') } }, instagram_branded_content: { sponsor_id: CREATOR_IG } } } },
        { id: 'ad', label: 'Partnership ad', tool: 'meta_create_ad', arguments: { adSetId: '300', creativeId: ref('creative'), name: 'ISO partnership' } },
      ] }] });
    expect(() => validatePlan(plan)).not.toThrow();
  });
});

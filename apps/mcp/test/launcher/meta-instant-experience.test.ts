import { describe, expect, it } from 'vitest';
import { resolveArguments, validatePlan } from '../../src/launcher/policy';
import { planSchema, type LaunchPlan } from '../../src/launcher/schema';
import { png, ref } from './fixtures';

const PAGE = '9900000000000101';
const upload = (id: string) => ({ id: 'up_' + id, label: 'Page photo ' + id, tool: 'meta_upload_page_photo', arguments: { pageId: PAGE, bytesBase64: { $asset: 'hero', field: 'bytesBase64' } } });
const photo = (id: string) => ({ id, label: 'Photo ' + id, tool: 'meta_create_instant_experience_element', arguments: { pageId: PAGE, element: { canvas_photo: { photo_id: ref('up_' + id) } } } });
function plan(link: unknown = ref('experience', '/verification/canvas_link', 'https://fb.com/canvas_doc/1')): LaunchPlan {
  return planSchema.parse({ title: 'ISO Collection', brief: 'Paused Collection ad on a new Instant Experience.', assets: [{ id: 'hero', name: 'Hero.png', mimeType: 'image/png', bytesBase64: png }], targets: [{ id: 'meta', platform: 'meta_ads', accountId: 'act_990000000000001', currency: 'EUR', formats: ['collection'], steps: [
    upload('a'), upload('b'), photo('a'), photo('b'),
    { id: 'carousel', label: 'Carousel', tool: 'meta_create_instant_experience_element', arguments: { pageId: PAGE, element: { canvas_carousel: { child_elements: [ref('a'), ref('b')] } } } },
    { id: 'experience', label: 'Experience', tool: 'meta_create_instant_experience', arguments: { pageId: PAGE, name: 'ISO IE', bodyElementIds: [ref('carousel')], publish: true } },
    { id: 'creative', label: 'Collection creative', tool: 'meta_create_adcreative', arguments: { name: 'ISO Collection', spec: { object_story_spec: { page_id: PAGE, link_data: { link, image_hash: 'hash', message: 'Get MCP Ads',
      collection_thumbnails: [{ element_id: ref('a'), element_crops: { '100x100': [[0, 0], [1080, 1080]] } }] } } } } },
  ] }] });
}

describe('A Collection and its Instant Experience in one launch', () => {
  it('binds Page photos, carousel children, body elements and the published canvas link to earlier steps', () => {
    const p = plan();
    expect(() => validatePlan(p)).not.toThrow();
    const target = p.targets[0], step = (id: string) => target.steps.find(s => s.id === id)!;
    const results = { up_a: { result: { id: '21' } }, up_b: { result: { id: '22' } }, a: { result: { id: '11' } }, b: { result: { id: '12' } }, carousel: { result: { id: '13' } },
      experience: { applied: true, result: { id: '14' }, verification: { id: '14', is_published: true, canvas_link: 'https://fb.com/canvas_doc/14' } } };
    expect((resolveArguments(step('up_a'), target, p, results) as any).bytesBase64).toBe(png);
    expect((resolveArguments(step('a'), target, p, results) as any).element.canvas_photo.photo_id).toBe('21');
    expect((resolveArguments(step('carousel'), target, p, results) as any).element.canvas_carousel.child_elements).toEqual(['11', '12']);
    const creative = resolveArguments(step('creative'), target, p, results) as any;
    expect(creative.spec.object_story_spec.link_data).toMatchObject({ link: 'https://fb.com/canvas_doc/14', collection_thumbnails: [{ element_id: '11' }] });
  });
  it('binds a link only to the canvas_link an Instant Experience step read back', () => {
    expect(() => validatePlan(plan(ref('experience', '/result/id')))).toThrow('References cannot change link');
    expect(() => validatePlan(plan(ref('a', '/verification/canvas_link', 'https://fb.com/canvas_doc/1')))).toThrow('References cannot change link');
  });
});

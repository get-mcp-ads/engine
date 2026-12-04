import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { expect, vi } from 'vitest';
import { planSchema, type LaunchPlan } from '../../src/launcher/schema';
import { ref } from './fixtures';

export type Row = Record<string, any>;
export type Variant = 'square' | 'story';
export type Mode = 'placement-adaptation' | 'separate-ads';
export const variants: Variant[] = ['square', 'story'];
export const copy = 'One creative, two formats';
export const destination = 'https://example.com/collection?utm_campaign=figma-fixture';
export const nodeIds = { square: '1:2', story: '1:3' };
export const dimensions = { square: { width: 1080, height: 1080 }, story: { width: 1080, height: 1920 } };
export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const pngFixtures = new Map<string, Buffer>();

export function png(variant: Variant, revision = 1): Buffer {
  const key = `${variant}-${revision}`, existing = pngFixtures.get(key); if (existing) return existing;
  const { width, height } = dimensions[variant];
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]); let crc = 0xffffffff;
    for (const byte of body) { crc ^= byte; for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4); length.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const pixels = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.set([revision * 40, variant === 'square' ? 90 : 180, 200, 255], y * (width * 4 + 1) + x * 4 + 1);
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
  pngFixtures.set(key, bytes); return bytes;
}

export function fixtureStorage() {
  const objects = new Map<string, Uint8Array>(), uploads = new Map<string, any>();
  const bucket = {
    async createMultipartUpload(key: string) {
      const parts: Uint8Array[] = [];
      const session = { uploadId: crypto.randomUUID(), async uploadPart(n: number, bytes: Uint8Array) { parts[n - 1] = bytes.slice(); return { partNumber: n, etag: `part-${n}` }; },
        async complete() { objects.set(key, Buffer.concat(parts)); return {}; }, async abort() {} };
      uploads.set(session.uploadId, session); return session;
    },
    resumeMultipartUpload(_key: string, id: string) { return uploads.get(id); },
    async get(key: string, options?: { range: { offset: number; length: number } }) {
      const bytes = objects.get(key); if (!bytes) return null;
      const part = options?.range ? bytes.slice(options.range.offset, options.range.offset + options.range.length) : bytes;
      return { size: bytes.length, body: new ReadableStream({ start(c) { c.enqueue(part); c.close(); } }), arrayBuffer: async () => Uint8Array.from(part).buffer };
    },
    async head(key: string) { const bytes = objects.get(key); return bytes ? { size: bytes.length } : null; },
    async delete(key: string) { objects.delete(key); },
  } as unknown as R2Bucket;
  return { bucket, objects };
}

export function simulatedProviders() {
  const entities = new Map<string, Row>(), images = new Map<string, Row>();
  const writes: { endpoint: string; id: string; body: Row }[] = [], figmaCalls: string[] = [];
  let sequence = 1000;
  const request = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const u = new URL(String(input)), endpoint = u.pathname.split('/').at(-1)!;
    if (u.hostname === 'api.figma.com') {
      figmaCalls.push(u.href);
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer fixture-figma-token');
      const version = u.searchParams.get('version'); expect(['v1', 'v2']).toContain(version);
      const ids = u.searchParams.get('ids')!.split(',');
      if (endpoint === 'nodes') return Response.json({ version, nodes: Object.fromEntries(ids.map(id => {
        const variant = variants.find(v => nodeIds[v] === id)!; expect(variant).toBeDefined();
        return [id, { document: { id, name: variant, type: 'FRAME', absoluteBoundingBox: dimensions[variant] } }];
      })) });
      if (u.pathname === '/v1/images/FileA') {
        expect(u.searchParams.get('format')).toBe('png'); expect(u.searchParams.get('scale')).toBe('1');
        return Response.json({ images: Object.fromEntries(ids.map(id => [id, `https://s3-alpha-sig.figma.com/${version}/${variants.find(v => nodeIds[v] === id)}.png`])) });
      }
      throw new Error(`Unexpected Figma fixture request: ${u.pathname}`);
    }
    if (u.hostname === 's3-alpha-sig.figma.com') {
      expect(new Headers(init.headers).has('authorization')).toBe(false);
      const [, version, filename] = u.pathname.split('/'), variant = filename.split('.')[0] as Variant;
      expect(variants).toContain(variant); const bytes = png(variant, version === 'v2' ? 2 : 1);
      return new Response(init.method === 'HEAD' ? null : bytes, { headers: { 'content-length': String(bytes.length), 'content-type': 'image/png' } });
    }
    expect(u.hostname).toBe('graph.facebook.com');
    if (init.method === 'POST') {
      if (['adimages', 'campaigns', 'adsets', 'adcreatives', 'ads'].includes(endpoint)) expect(u.pathname.split('/').at(-2)).toBe('act_123');
      const raw = Object.fromEntries(new URLSearchParams(String(init.body)));
      const body = Object.fromEntries(Object.entries(raw).map(([key, value]) => { try { return [key, JSON.parse(value)]; } catch { return [key, value]; } }));
      expect(body.execution_options).toBeUndefined();
      if (endpoint === 'adimages') {
        const bytes = Buffer.from(body.bytes, 'base64'), hash = digest(bytes), variant = variants.find(v => png(v).equals(bytes) || png(v, 2).equals(bytes))!;
        expect(variant).toBeDefined(); images.set(hash, { hash, name: variant, ...dimensions[variant] });
        writes.push({ endpoint, id: hash, body }); return Response.json({ images: { fixture: { hash } } });
      }
      if (/^\d+$/.test(endpoint)) {
        const entity = entities.get(endpoint); expect(entity).toBeDefined();
        expect(entity!.account_id).toBe('123');
        if (body.creative?.creative_id) expect(entities.get(String(body.creative.creative_id))?.account_id).toBe('123');
        entities.set(endpoint, { ...entity, ...body }); writes.push({ endpoint, id: endpoint, body }); return Response.json({ success: true });
      }
      expect(['campaigns', 'adsets', 'adcreatives', 'ads']).toContain(endpoint);
      if (endpoint !== 'adcreatives') expect(body.status).toBe('PAUSED');
      if (endpoint === 'adsets') expect(entities.get(String(body.campaign_id))?.account_id).toBe('123');
      if (endpoint === 'ads') {
        expect(entities.get(String(body.adset_id))?.account_id).toBe('123');
        expect(entities.get(String(body.creative.creative_id))?.account_id).toBe('123');
      }
      if (endpoint === 'adcreatives') {
        const hashes = [body.object_story_spec?.link_data?.image_hash, ...(body.asset_feed_spec?.images ?? []).map((image: Row) => image.hash)].filter(Boolean);
        expect(hashes.length).toBeGreaterThan(0);
        for (const hash of hashes) expect(images.has(hash)).toBe(true);
      }
      const id = String(sequence++); entities.set(id, { ...body, id, account_id: '123' }); writes.push({ endpoint, id, body }); return Response.json({ id });
    }
    if (endpoint === 'act_123') return Response.json({ id: endpoint, currency: 'EUR' });
    if (endpoint === 'adimages') return Response.json({ data: [...images.values()] });
    const entity = entities.get(endpoint); expect(entity, `Unknown simulated Meta GET ${u.pathname}`).toBeDefined();
    return Response.json(entity);
  });
  return { request, entities, images, writes, figmaCalls };
}

export function nativeSpec(mode: Mode, variant?: Variant, square: unknown = ref('upload-square', '/result/images/*/hash', 'square-hash'), story: unknown = ref('upload-story', '/result/images/*/hash', 'story-hash')) {
  const link = { link: destination, message: copy, name: 'Collection', call_to_action: { type: 'LEARN_MORE', value: { link: destination } } };
  if (mode === 'separate-ads') return { object_story_spec: { page_id: '99', link_data: { ...link, image_hash: variant === 'square' ? square : story } } };
  return { object_story_spec: { page_id: '99', link_data: link }, asset_feed_spec: {
    images: [{ hash: square, adlabels: [{ name: 'square' }] }, { hash: story, adlabels: [{ name: 'story' }] }],
    bodies: [{ text: copy }], titles: [{ text: 'Collection' }], link_urls: [{ website_url: destination }], call_to_action_types: ['LEARN_MORE'], ad_formats: ['SINGLE_IMAGE'],
    asset_customization_rules: [
      { customization_spec: { publisher_platforms: ['facebook', 'instagram'], facebook_positions: ['feed'], instagram_positions: ['stream'] }, image_label: { name: 'square' } },
      { customization_spec: { publisher_platforms: ['facebook', 'instagram'], facebook_positions: ['story'], instagram_positions: ['story'] }, image_label: { name: 'story' } },
    ],
  } };
}

export function creationPlan(mode: Mode, media: Record<Variant, string>): LaunchPlan {
  const steps: Row[] = variants.map(v => ({ id: `upload-${v}`, label: `Upload ${v} once`, tool: 'meta_upload_ad_image', arguments: { bytesBase64: { $asset: v, field: 'bytesBase64' } } }));
  const uses: { variant: Variant; targetId: string; stepId: string }[] = [];
  for (let campaign = 1; campaign <= 2; campaign++) {
    const campaignId = `campaign-${campaign}`;
    steps.push({ id: campaignId, label: campaignId, tool: 'meta_create_campaign', arguments: { name: campaignId, objective: 'OUTCOME_TRAFFIC' } });
    for (let group = 1; group <= 2; group++) {
      const groupId = `${campaignId}-group-${group}`;
      steps.push({ id: groupId, label: groupId, tool: 'meta_create_adset', arguments: { campaignId: ref(campaignId), name: groupId, currency: 'EUR', dailyBudget: 20,
        configuration: { optimization_goal: 'LINK_CLICKS', billing_event: 'IMPRESSIONS', targeting: { geo_locations: { countries: ['FR'] }, publisher_platforms: ['facebook', 'instagram'], facebook_positions: ['feed', 'story'], instagram_positions: ['stream', 'story'] } } } });
      for (const variant of variants) {
        const adId = `${groupId}-${variant}`, creativeId = `${adId}-creative`;
        steps.push({ id: creativeId, label: creativeId, tool: 'meta_create_adcreative', arguments: { name: creativeId, spec: nativeSpec(mode, variant) } });
        steps.push({ id: adId, label: adId, tool: 'meta_create_ad', arguments: { name: adId, adSetId: ref(groupId), creativeId: ref(creativeId) } });
        uses.push({ variant, targetId: 'meta', stepId: adId });
      }
    }
  }
  const medium = (v: Variant) => ({ assetId: v, role: 'variant', ratio: v === 'square' ? '1:1' : '9:16' });
  const creativeGroups = mode === 'placement-adaptation'
    ? [{ id: 'concept', label: 'Same creative, two placements', format: 'image', media: variants.map(v => ({ ...medium(v), placement: v === 'square' ? 'facebook.feed' : 'instagram.story' })), uses: uses.map(({ variant: _, ...use }) => use) }]
    : variants.map(v => ({ id: v, label: `Same concept: ${v}`, format: 'image', media: [medium(v)], uses: uses.filter(u => u.variant === v).map(({ variant: _, ...use }) => use) }));
  return planSchema.parse({ title: `Figma ${mode}`, brief: 'Synthetic fixture: same creative across two campaigns, two ad sets each, two ads each.', assets: variants.map(v => ({ id: v, name: `${v}.png`, mimeType: 'image/png', mediaId: media[v] })), creativeGroups,
    targets: [{ id: 'meta', platform: 'meta_ads', accountId: '123', currency: 'EUR', formats: ['image'], steps }] });
}

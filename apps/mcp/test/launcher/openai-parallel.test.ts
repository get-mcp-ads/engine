import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeLaunch, type ExecuteTool } from '../../src/launcher/engine';
import { planSchema } from '../../src/launcher/schema';
import { bytes, memoryStore, png, ref } from './fixtures';

const out = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const env = { LAUNCHER_MODE: 'production' } as never;

function plan(images: number) {
  const steps: Record<string, unknown>[] = [];
  for (let i = 1; i <= images; i++) steps.push(
    { id: `up${i}`, label: 'Upload image', tool: 'openai_ads_upload_image', arguments: { requestId: crypto.randomUUID(), filename: `V0${i}.jpg`, mimeType: 'image/jpeg', bytesBase64: bytes } },
    { id: `ad${i}`, label: 'Create ad', tool: 'openai_ads_create_ad', arguments: { requestId: crypto.randomUUID(), body: { ad_group_id: 'adgrp_1', name: `Ad ${i}`, status: 'paused', creative: { type: 'chat_card', title: 'Your campaigns in the chat', body: 'Run every ad platform from one conversation.', target_url: 'https://example.com/', file_id: ref(`up${i}`, '/result/file_id', 'file_x') } } } },
  );
  return planSchema.parse({ title: 'ChatGPT Ads', brief: 'Six chat cards.', assets: [{ id: 'hero', name: 'Hero.png', mimeType: 'image/png', bytesBase64: png }], targets: [{ id: 'chatgpt', platform: 'openai_ads', accountId: 'adacct_test', currency: 'EUR', formats: ['image'], steps }] });
}

describe('Launcher runs ChatGPT Ads uploads and ads together', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse('2026-11-18T21:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it('waits out a 429 on one upload, then applies it once, with the others sent in parallel', async () => {
    const { store, launch } = await memoryStore(plan(6));
    let state = await store.approve(launch), open = 0;
    const peak: Record<string, number> = {}, sent: Record<string, number> = {};
    const call: ExecuteTool = async (name, args) => {
      if (args.confirm !== true) return out({ applied: false, confirmationToken: crypto.randomUUID() });
      const key = String(args.filename ?? (args.body as { name: string }).name);
      sent[key] = (sent[key] ?? 0) + 1;
      open++; peak[name] = Math.max(peak[name] ?? 0, open);
      await new Promise(resolve => setTimeout(resolve, 5));
      open--;
      if (key === 'V03.jpg' && sent[key] === 1) {
        const retryAt = new Date(Date.now() + 10_000).toISOString();
        return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'RATE_LIMITED' }, applied: false, outcome: 'rate_limited', retryAt, retrySafe: true }) }], _meta: { providerNotApplied: 'rate_limited', providerRetryAt: retryAt } };
      }
      if (name === 'openai_ads_upload_image') return out({ applied: true, action: name, result: { file_id: `file_${key}` }, verification: { confirmed: true } });
      return out({ applied: true, action: name, result: { id: `ad_${key}`, status: 'paused' }, verification: { confirmed: true, fieldsConfirmed: true, parentMembershipConfirmed: true } });
    };
    for (let pass = 0; pass < 60; pass++) {
      state = (await executeLaunch(state, store, call, env, async () => {})).launch;
      const all = Object.values(state.steps);
      if (all.every(s => s.status === 'succeeded') || all.some(s => ['blocked', 'unknown'].includes(s.status))) break;
      vi.setSystemTime(Date.now() + 20_000);
    }
    expect(Object.values(state.steps).map(s => s.status)).toEqual(Array(12).fill('succeeded'));
    expect(sent['V03.jpg']).toBe(2);
    expect(Object.entries(sent).filter(([k]) => k !== 'V03.jpg').every(([, n]) => n === 1)).toBe(true);
    expect(peak.openai_ads_upload_image).toBeGreaterThan(1);
    expect(peak.openai_ads_create_ad).toBeGreaterThan(1);
  });
});

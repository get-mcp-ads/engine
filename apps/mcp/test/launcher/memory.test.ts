import { afterEach, describe, expect, it, vi } from 'vitest';
import { BINARY_COPIES, HOLD_LIMIT_MS, IMPORT_MEMORY, MEMORY_BUDGET, MemoryBusy, SNAPCHAT_COPIES, SNAPCHAT_PART, memoryInUse, reserveMemory, stepMemory, withMemory } from '../../src/launcher/memory';

const tick = () => new Promise(r => setTimeout(r, 0));
const MiB = 1024 * 1024;

describe('Launcher memory per isolate', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('admits work up to the budget, then lets the rest wait in arrival order', async () => {
    const order: string[] = [];
    const a = await reserveMemory(40 * MiB), b = await reserveMemory(30 * MiB);
    const c = reserveMemory(10 * MiB).then(r => { order.push('c'); return r; });
    const d = reserveMemory(1 * MiB).then(r => { order.push('d'); return r; });
    await tick();
    expect(order).toEqual([]);
    expect(memoryInUse()).toEqual({ used: 70 * MiB, waiting: 2 });
    a();
    const [rc, rd] = await Promise.all([c, d]);
    expect(order).toEqual(['c', 'd']);
    b(); rc(); rd();
    expect(memoryInUse()).toEqual({ used: 0, waiting: 0 });
  });

  it('runs work larger than the budget alone instead of never', async () => {
    const small = await reserveMemory(IMPORT_MEMORY);
    const huge = reserveMemory(16 * MiB * BINARY_COPIES);
    await tick();
    expect(memoryInUse().waiting).toBe(1);
    small();
    const release = await huge;
    expect(memoryInUse().used).toBe(MEMORY_BUDGET);
    release(); release();
    expect(memoryInUse()).toEqual({ used: 0, waiting: 0 });
  });

  it('gives the room back when the work fails', async () => {
    await expect(withMemory(IMPORT_MEMORY, async () => { throw new Error('transfer failed'); })).rejects.toThrow('transfer failed');
    expect(memoryInUse()).toEqual({ used: 0, waiting: 0 });
  });

  it('gives up a wait in time, holding nothing, and lets the next ones in', async () => {
    vi.useFakeTimers();
    const big = await reserveMemory(60 * MiB);
    const late = reserveMemory(30 * MiB, 1000);
    const after = reserveMemory(5 * MiB, 5000);
    const refused = expect(late).rejects.toBeInstanceOf(MemoryBusy);
    await vi.advanceTimersByTimeAsync(1001);
    await refused;
    const r = await after;
    expect(memoryInUse()).toEqual({ used: 65 * MiB, waiting: 0 });
    big(); r();
    expect(memoryInUse()).toEqual({ used: 0, waiting: 0 });
  });

  it('takes back a reservation never returned, once no invocation can still hold it', async () => {
    vi.useFakeTimers();
    await reserveMemory(MEMORY_BUDGET);
    const next = reserveMemory(IMPORT_MEMORY);
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS + 1);
    const other = await reserveMemory(1 * MiB).then(r => r);
    const release = await next;
    expect(memoryInUse().used).toBe(IMPORT_MEMORY + 1 * MiB);
    release(); other();
    expect(memoryInUse()).toEqual({ used: 0, waiting: 0 });
  });

  it('asks memory only for steps that decode bytes', () => {
    const plan = { assets: [
      { id: 'img', name: 'a.jpg', mimeType: 'image/jpeg', mediaId: 'm1', frozen: { sha256: 'x', byteLength: 2 * MiB, expiresAt: '2026-11-30T00:00:00Z' } },
      { id: 'vid', name: 'b.mp4', mimeType: 'video/mp4', mediaId: 'm2', frozen: { sha256: 'y', byteLength: 9 * MiB, expiresAt: '2026-11-30T00:00:00Z' } },
    ] } as never;
    const step = (args: Record<string, unknown>) => ({ id: 's', label: 'S', tool: 't', phase: 'build', arguments: args }) as never;
    expect(stepMemory(plan, step({ image: { $asset: 'img', field: 'bytesBase64' } }))).toBe(2 * MiB * BINARY_COPIES);
    expect(stepMemory(plan, step({ file_url: { $asset: 'vid', field: 'url' } }))).toBe(0);
    expect(stepMemory(plan, step({ name: 'Campaign' }))).toBe(0);
    const snap = (args: Record<string, unknown>) => ({ id: 's', label: 'S', tool: 'snapchat_upload_frozen_part', phase: 'build', arguments: args }) as never;
    expect(stepMemory(plan, snap({ sourceUrl: { $asset: 'vid', field: 'url' } }))).toBe(SNAPCHAT_PART * SNAPCHAT_COPIES);
    expect(stepMemory(plan, snap({ sourceUrl: { $asset: 'img', field: 'url' } }))).toBe(2 * MiB * SNAPCHAT_COPIES);
  });
});

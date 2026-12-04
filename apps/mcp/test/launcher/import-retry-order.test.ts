import { describe, expect, it, vi } from 'vitest';
import { sha256Hex, type Sql } from '../../src/db';
import { importSelection } from '../../src/launcher/media-store';
import { canonical } from '../../src/launcher/store';
import type { BoundAccount, Env } from '../../src/types';

const owner = { orgId: '52000000-0000-4000-8000-000000000001', workspaceId: '52000000-0000-4000-8000-000000000002', clerkUserId: 'user_retry', plan: 'pro' } as BoundAccount;
const env = { LAUNCHER_MEDIA: {} as R2Bucket, LAUNCHER_QUEUE: { send: vi.fn() } as unknown as Queue } as Env;
const connectionId = '52000000-0000-4000-8000-000000000003';
const file = (n: number) => ({ provider: 'frameio' as const, connectionId, fileId: `5cbade0a-408c-4168-b644-87b7250388d6:0000000${n}`, version: '2026-10-30T16:04:01.771677Z' });
const [a, b, c] = [file(1), file(2), file(3)];

function saved(inputHash: string) {
  const queries: string[] = [];
  const sql = vi.fn(async (strings: TemplateStringsArray) => {
    const query = strings.join('');
    queries.push(query);
    if (query.includes('SELECT id,input_hash FROM launcher_imports')) return [{ id: 'import-saved', input_hash: inputHash }];
    if (query.includes('FROM launcher_imports WHERE id=')) return [{ id: 'import-saved', state: 'ready', reserved_bytes: '0', consumed_bytes: '2', expires_at: '2026-11-01T16:25:40.779Z' }];
    if (query.includes('FROM launcher_media')) return [];
    throw new Error(`Unexpected SQL: ${query}`);
  }) as unknown as Sql;
  return { sql, queries };
}

describe('media import retries', () => {
  it('returns the saved lot when the same files come back in another order', async () => {
    const { sql, queries } = saved(await sha256Hex(canonical([a, b].map(canonical).sort())));
    const view = await importSelection(sql, env, owner, '52000000-0000-4000-8000-000000000010', [b, a]);
    expect(view.import.id).toBe('import-saved');
    expect(queries.some(q => q.includes('launcher_reserve_import'))).toBe(false);
  });

  it('still recognises a lot saved before, whose hash kept the order of the files', async () => {
    const { sql } = saved(await sha256Hex(canonical([b, a])));
    expect((await importSelection(sql, env, owner, '52000000-0000-4000-8000-000000000011', [b, a])).import.id).toBe('import-saved');
  });

  it('refuses the same request ID for other files', async () => {
    const { sql } = saved(await sha256Hex(canonical([a, b].map(canonical).sort())));
    await expect(importSelection(sql, env, owner, '52000000-0000-4000-8000-000000000012', [a, c])).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
  });
});

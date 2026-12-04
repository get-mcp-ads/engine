import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), workspace: vi.fn(), sql: vi.fn(), get: vi.fn(), set: vi.fn(), event: vi.fn() }));
vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: mocks.get, set: mocks.set }) }));
vi.mock('@/lib/workspace', () => ({ requireWorkspace: mocks.workspace }));
vi.mock('@/lib/data-api', () => ({ dataSql: mocks.sql, sameOrigin: () => true }));
import { finishSource } from './oauth';

const workspace = { orgId: crypto.randomUUID(), workspaceId: crypto.randomUUID(), userId: crypto.randomUUID(), role: 'owner' };
const request = () => new Request('https://app.example.test/api/launcher-sources/figma/callback?code=SECRET_CODE&state=SECRET_STATE');
let elapsed: number;
beforeEach(() => {
  vi.clearAllMocks();
  elapsed = 100;
  vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.auth.mockImplementation(async () => { elapsed += 5; return { userId: 'fixture-clerk' }; });
  mocks.workspace.mockImplementation(async () => { elapsed += 15; return workspace; });
  mocks.sql.mockImplementation(async () => { elapsed += 10; return [{ verifier: 'SECRET_VERIFIER' }]; });
  mocks.get.mockReturnValue({ value: 'SECRET_STATE' });
  vi.stubEnv('APP_BASE_URL', 'https://app.example.test');
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', '1'.repeat(64));
  vi.stubEnv('LAUNCHER_FIGMA_CLIENT_ID', 'fixture-client');
  vi.stubEnv('LAUNCHER_FIGMA_CLIENT_SECRET', 'SECRET_CLIENT');
  vi.stubGlobal('fetch', vi.fn(async () => {
    elapsed += 30_005;
    return Response.json({ error: 'invalid_grant', error_description: 'SECRET_DESCRIPTION', access_token: 'SECRET_ACCESS' }, { status: 400 });
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('keeps the existing failed exchange redirect and logs safe callback timings without retries or persistence', async () => {
  const response = await finishSource(request(), 'figma');
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('https://app.example.test/dashboard/exports?source=figma&status=exchange-failed');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(mocks.sql).toHaveBeenCalledTimes(1);
  expect(mocks.sql.mock.calls[0][0].join('')).toContain('DELETE FROM launcher_oauth_states');
  expect(console.warn).toHaveBeenCalledExactlyOnceWith('launcher_source_oauth_exchange_failed', {
    provider: 'figma', phase: 'token_response', httpStatus: 400, category: 'invalid_grant',
    timingsMs: { after_auth: 5, after_workspace: 20, state_validated: 30, token_response: 30_035 },
  });
  expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('SECRET');
  expect(JSON.stringify(mocks.event.mock.calls)).not.toContain('SECRET');
});

it.each(['signed-out', 'member', 'wrong-cookie', 'consumed-state'])('does not bypass the existing %s guard for diagnostics', async guard => {
  if (guard === 'signed-out') mocks.auth.mockResolvedValue({ userId: null });
  if (guard === 'member') mocks.workspace.mockResolvedValue({ ...workspace, role: 'member' });
  if (guard === 'wrong-cookie') mocks.get.mockReturnValue({ value: 'OTHER_STATE' });
  if (guard === 'consumed-state') mocks.sql.mockResolvedValue([]);
  expect((await finishSource(request(), 'figma')).status).toBe(303);
  expect(fetch).not.toHaveBeenCalled();
  expect(console.warn).not.toHaveBeenCalled();
});

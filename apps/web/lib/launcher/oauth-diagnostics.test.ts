import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sourceOAuthDiagnostic } from './oauth-diagnostics';

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('logs only allowlisted labels, HTTP status and elapsed phase times', async () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(100);
  const diagnostic = sourceOAuthDiagnostic('figma');
  now.mockReturnValue(103.2); diagnostic.mark('after_auth');
  now.mockReturnValue(125); diagnostic.mark('after_workspace');
  now.mockReturnValue(130); diagnostic.mark('state_validated');
  now.mockReturnValue(30_160); diagnostic.mark('token_response');
  await diagnostic.exchangeFailed(Response.json({
    error: 'invalid_grant', error_description: 'code=SECRET_CODE&state=SECRET_STATE',
    access_token: 'SECRET_ACCESS', refresh_token: 'SECRET_REFRESH',
    client_secret: 'SECRET_CLIENT', url: 'https://secret.example/token?auth=SECRET_AUTH',
  }, { status: 400, headers: { 'x-secret': 'SECRET_HEADER' } }));
  expect(warn).toHaveBeenCalledExactlyOnceWith('launcher_source_oauth_exchange_failed', {
    provider: 'figma', phase: 'token_response', httpStatus: 400, category: 'invalid_grant',
    timingsMs: { after_auth: 3, after_workspace: 25, state_validated: 30, token_response: 30_060 },
  });
  expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
});

it.each([
  '{invalid SECRET_BODY',
  'SECRET_HTML <html>Forbidden</html>',
  JSON.stringify({ error: 'invalid_grant SECRET_CODE', error_description: 'SECRET_DESCRIPTION' }),
  JSON.stringify({ error: { message: 'invalid_grant', token: 'SECRET_TOKEN' } }),
  JSON.stringify({ error_description: 'invalid_grant SECRET_CODE' }),
  JSON.stringify([{ error: 'invalid_grant', token: 'SECRET_TOKEN' }]),
  JSON.stringify({ error: 'INVALID_GRANT' }),
  'null',
  '',
])('maps invalid or unrecognized error bodies to unknown (%#)', async body => {
  await sourceOAuthDiagnostic('dropbox').exchangeFailed(new Response(body, { status: 401 }));
  expect(warn).toHaveBeenCalledExactlyOnceWith('launcher_source_oauth_exchange_failed', {
    provider: 'dropbox', phase: 'token_response', httpStatus: 401, category: 'unknown',
    timingsMs: { after_auth: null, after_workspace: null, state_validated: null, token_response: null },
  });
  expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
});

it.each([302, 429, 500, 503])('retains HTTP %i without exposing headers or status text', async status => {
  await sourceOAuthDiagnostic('google_drive').exchangeFailed(new Response(null, {
    status, statusText: 'SECRET_STATUS', headers: { location: 'https://secret.example/?code=SECRET_CODE' },
  }));
  expect(warn.mock.calls[0][1]).toMatchObject({ provider: 'google_drive', httpStatus: status, category: 'unknown' });
  expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
});

it('never logs an unrecognized provider value or arbitrary error category', async () => {
  await sourceOAuthDiagnostic('SECRET_PROVIDER').exchangeFailed(Response.json({ error: 'SECRET_CATEGORY' }, { status: 400 }));
  expect(warn.mock.calls[0][1]).toMatchObject({ provider: 'unknown', category: 'unknown' });
  expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
});

it('stops at 2 KiB, ignores a later valid error, and cancels the remaining stream', async () => {
  const cancel = vi.fn();
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    controller.enqueue(new TextEncoder().encode(pull.mock.calls.length === 1 ? ' '.repeat(2048) : '{"error":"invalid_grant","secret":"SECRET_BODY"}'));
  });
  const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 });
  await sourceOAuthDiagnostic('figma').exchangeFailed(new Response(body, { status: 400 }));
  expect(pull).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0][1]).toMatchObject({ category: 'unknown' });
});

it('rejects oversized chunks even when Content-Length claims a short JSON body', async () => {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"error":"invalid_grant","secret":"' + 'SECRET'.repeat(1000) + '"}')); },
    cancel,
  });
  await sourceOAuthDiagnostic('figma').exchangeFailed(new Response(body, { status: 400, headers: { 'content-length': '32' } }));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0][1]).toMatchObject({ category: 'unknown' });
  expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
});

it('bounds slow body reads and cancels without waiting on a slow cancellation', async () => {
  vi.useFakeTimers();
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const body = new ReadableStream<Uint8Array>({ cancel });
  const result = sourceOAuthDiagnostic('figma').exchangeFailed(new Response(body, { status: 400 }));
  await vi.advanceTimersByTimeAsync(250);
  await result;
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0][1]).toMatchObject({ category: 'unknown' });
});

it('does not log thrown stream errors or let logger failures alter OAuth handling', async () => {
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error('SECRET_NETWORK')); } });
  await sourceOAuthDiagnostic('figma').exchangeFailed(new Response(body, { status: 400 }));
  expect(warn.mock.calls[0][1]).toMatchObject({ category: 'unknown' });
  expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
  warn.mockImplementation(() => { throw new Error('SECRET_LOGGER'); });
  await expect(sourceOAuthDiagnostic('figma').exchangeFailed(new Response(null, { status: 500 }))).resolves.toBeUndefined();
});

it('does not inspect or log successful token responses', async () => {
  const response = Response.json({ access_token: 'SECRET_ACCESS', refresh_token: 'SECRET_REFRESH' });
  await sourceOAuthDiagnostic('figma').exchangeFailed(response);
  expect(response.bodyUsed).toBe(false);
  expect(warn).not.toHaveBeenCalled();
});

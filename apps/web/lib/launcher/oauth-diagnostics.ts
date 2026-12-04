import { CLOUD_PROVIDERS, type CloudProvider } from '@get-mcp-ads/db/launcher';

const ERROR_BODY_LIMIT = 2 * 1024;
const ERROR_BODY_TIMEOUT_MS = 250;
const categories = [
  'invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client',
  'unsupported_grant_type', 'invalid_scope', 'access_denied', 'server_error',
  'temporarily_unavailable',
] as const;
type Category = typeof categories[number] | 'unknown';
const phases = ['after_auth', 'after_workspace', 'state_validated', 'token_response'] as const;
type Phase = typeof phases[number];

async function errorCategory(response: Response): Promise<Category> {
  if (!response.body) return 'unknown';
  const reader = response.body.getReader();
  const bytes = new Uint8Array(ERROR_BODY_LIMIT);
  let length = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ERROR_BODY_TIMEOUT_MS); });
  try {
    for (let reads = 0; length < bytes.length && reads < ERROR_BODY_LIMIT; reads++) {
      const chunk = await Promise.race([reader.read(), timeout]);
      if (!chunk) return 'unknown';
      if (chunk.done) break;
      const remaining = bytes.length - length;
      bytes.set(chunk.value.subarray(0, remaining), length);
      length += Math.min(remaining, chunk.value.byteLength);
      if (chunk.value.byteLength > remaining) return 'unknown';
    }
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
    const error = body && typeof body === 'object' && !Array.isArray(body) && 'error' in body ? body.error : undefined;
    return typeof error === 'string' && categories.includes(error as typeof categories[number]) ? error as Category : 'unknown';
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function sourceOAuthDiagnostic(value: string) {
  const provider = CLOUD_PROVIDERS.includes(value as CloudProvider) ? value as CloudProvider : 'unknown';
  const started = performance.now();
  const timingsMs: Record<Phase, number | null> = {
    after_auth: null, after_workspace: null, state_validated: null, token_response: null,
  };
  const mark = (phase: Phase) => {
    if (!phases.includes(phase)) return;
    const elapsed = performance.now() - started;
    timingsMs[phase] = Number.isFinite(elapsed) ? Math.max(0, Math.round(elapsed)) : null;
  };
  return {
    mark,
    async exchangeFailed(response: Response): Promise<void> {
      if (response.ok) return;
      try {
        const category = await errorCategory(response);
        console.warn('launcher_source_oauth_exchange_failed', {
          provider, phase: 'token_response', httpStatus: response.status, category,
          timingsMs: { ...timingsMs },
        });
      } catch {
      }
    },
  };
}

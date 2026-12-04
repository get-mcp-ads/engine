import { auth } from '@/lib/auth';
import { encryptToken } from '@get-mcp-ads/db/crypto';
import { KeepeekError, keepeekInstance, verifyKeepeek } from '@get-mcp-ads/db/keepeek';
import { dataSql, sameOrigin } from '@/lib/data-api';
import { requireWorkspace } from '@/lib/workspace';

const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
export async function connectKeepeek(request: Request) {
  const session = await auth(); if (!session.userId) return new Response(null, { status: 401 });
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const w = await requireWorkspace(); if (!['owner', 'admin'].includes(w.role)) return fail(403, 'ADMIN_REQUIRED', 'Only a workspace administrator can connect Keepeek.');
  if (!process.env.TOKEN_ENCRYPTION_KEY) return fail(503, 'NOT_CONFIGURED', 'Media encryption is unavailable.');
  const body = await request.json().catch(() => null) as { instance?: unknown; login?: unknown; password?: unknown } | null;
  const login = typeof body?.login === 'string' ? body.login.trim() : '', password = typeof body?.password === 'string' ? body.password : '';
  if (typeof body?.instance !== 'string' || !login || !password || login.length > 200 || password.length > 500 || body.instance.length > 300) return fail(400, 'FIELDS_REQUIRED', 'Enter the Keepeek address, the API login and its password.');
  let instance: string;
  try { instance = keepeekInstance(body.instance); } catch (error) { return fail(400, 'INSTANCE_INVALID', error instanceof KeepeekError ? error.message : 'Enter the address of your Keepeek.'); }
  const credentials = { instance, login, password };
  try {
    await verifyKeepeek(credentials, (url, init) => fetch(url, init));
  } catch (error) {
    if (error instanceof KeepeekError) return fail(error.code === 'SOURCE_RECONNECT' ? 401 : 400, error.code === 'SOURCE_RECONNECT' ? 'CREDENTIALS_REFUSED' : 'INSTANCE_UNREADABLE', error.code === 'SOURCE_RECONNECT' ? 'Keepeek refused this login and password.' : error.message);
    return fail(400, 'INSTANCE_UNREADABLE', 'This address does not answer as a Keepeek. Check it, then retry.');
  }
  const host = new URL(instance).hostname;
  const encrypted = encryptToken(JSON.stringify(credentials), process.env.TOKEN_ENCRYPTION_KEY);
  const [row] = await dataSql<{ id: string }>`SELECT launcher_connect_account(${w.orgId},${w.workspaceId},'keepeek',${`${host}|${login}`},${`${login} · ${host}`},${encrypted},'[]'::jsonb,${w.userId}) AS id`;
  return Response.json({ connected: true, connectionId: row?.id ?? null, label: `${login} · ${host}` });
}

import type { BoundAccount, Env } from "./types";

type Row = Record<string, unknown>;

export type ElicitationMethod = "elicitation/create" | "openai/elicitation/create";
export type InputRequest = { method: ElicitationMethod; params: Row };
export type InputRequired = {
  resultType: "input_required";
  inputRequests?: Record<string, InputRequest>;
  requestState?: string;
};

const STATE_TTL_MS = 30 * 60 * 1000;

function record(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const row = record(value);
  if (row) {
    return `{${Object.keys(row).filter((k) => row[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(row[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function stateKey(env: Env): Promise<CryptoKey | null> {
  const material = env.TOKEN_ENCRYPTION_KEY ?? env.MCP_DEV_TOKEN;
  if (!material) return null;
  return crypto.subtle.importKey("raw", new TextEncoder().encode(`mcp-request-state:${material}`),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array | null {
  try {
    const b64 = value.replaceAll("-", "+").replaceAll("_", "/");
    const binary = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export function principalOf(account: BoundAccount): string {
  return `${account.orgId}:${account.userId ?? account.clerkUserId}`;
}

async function argumentsDigest(tool: string, args: Row): Promise<string> {
  const { inputResponses: _responses, requestState: _state, ...rest } = args;
  return (await sha256Hex(`${tool}\u0000${canonicalJson(rest)}`)).slice(0, 32);
}

export async function sealRequestState(env: Env, account: BoundAccount, tool: string, args: Row, data: unknown, now = Date.now()): Promise<string | null> {
  const key = await stateKey(env);
  if (!key) return null;
  const payload = { v: 1, p: principalOf(account), t: tool, d: await argumentsDigest(tool, args), e: now + STATE_TTL_MS, s: data ?? null };
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  return `${body}.${toBase64Url(signature)}`;
}

export async function openRequestState(env: Env, account: BoundAccount, tool: string, args: Row, token: unknown, now = Date.now()): Promise<{ data: unknown } | null> {
  if (typeof token !== "string" || token.length > 16_384) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const key = await stateKey(env);
  const signatureBytes = fromBase64Url(signature);
  if (!key || !signatureBytes) return null;
  if (!await crypto.subtle.verify("HMAC", key, signatureBytes, new TextEncoder().encode(body))) return null;
  const raw = fromBase64Url(body);
  if (!raw) return null;
  let payload: Row;
  try { payload = JSON.parse(new TextDecoder().decode(raw)) as Row; } catch { return null; }
  if (payload.v !== 1 || payload.p !== principalOf(account) || payload.t !== tool) return null;
  if (typeof payload.e !== "number" || payload.e < now) return null;
  if (payload.d !== await argumentsDigest(tool, args)) return null;
  return { data: payload.s };
}

export function formResponse(inputResponses: unknown, key: string): { action: "accept"; content: Row } | { action: "decline" | "cancel" } | null {
  const response = record(record(inputResponses)?.[key]);
  if (!response) return null;
  if (response.action === "accept") return { action: "accept", content: record(response.content) ?? {} };
  if (response.action === "decline" || response.action === "cancel") return { action: response.action };
  return null;
}

export function inputRequired(key: string, message: string, requestedSchema: Row, requestState: string | null, method: ElicitationMethod = "elicitation/create"): InputRequired {
  return {
    resultType: "input_required",
    inputRequests: { [key]: { method, params: { mode: "form", message, requestedSchema } } },
    ...(requestState ? { requestState } : {}),
  };
}

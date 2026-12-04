export const MODERN_VERSION = "2026-07-28";
export const MODERN_VERSIONS: readonly string[] = [MODERN_VERSION];

export const LEGACY_VERSIONS: readonly string[] = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];

export const META_KEYS = {
  protocolVersion: "io.modelcontextprotocol/protocolVersion",
  clientInfo: "io.modelcontextprotocol/clientInfo",
  clientCapabilities: "io.modelcontextprotocol/clientCapabilities",
  serverInfo: "io.modelcontextprotocol/serverInfo",
} as const;

export const MODERN_ERRORS = {
  headerMismatch: -32020,
  missingClientCapability: -32021,
  unsupportedProtocolVersion: -32022,
} as const;

const NAMED: Record<string, "name" | "uri"> = {
  "tools/call": "name",
  "prompts/get": "name",
  "resources/read": "uri",
};

type Row = Record<string, unknown>;

function record(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
}

export type ModernRequest = {
  version: string;
  clientCapabilities: Row;
  clientInfo: Row | null;
};

export type EraDecision =
  | { era: "legacy" }
  | { era: "modern"; request: ModernRequest }
  | { era: "error"; status: number; code: number; message: string; data?: Row };

export function decodeHeaderValue(value: string): string | null {
  const match = value.match(/^=\?base64\?([A-Za-z0-9+/=]*)\?=$/);
  if (!match) return value;
  try {
    const binary = atob(match[1]);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function decideEra(method: string, params: Row, headers: Headers): EraDecision {
  if (method === "initialize") return { era: "legacy" };
  const meta = record(params._meta);
  const bodyVersion = typeof meta?.[META_KEYS.protocolVersion] === "string" ? String(meta[META_KEYS.protocolVersion]) : undefined;
  const headerVersion = headers.get("mcp-protocol-version") ?? undefined;
  const headerIsLegacy = headerVersion !== undefined && LEGACY_VERSIONS.includes(headerVersion);

  if (bodyVersion === undefined && method !== "server/discover" && (headerVersion === undefined || headerIsLegacy)) {
    return { era: "legacy" };
  }

  if (bodyVersion !== undefined && headerVersion !== undefined && bodyVersion !== headerVersion) {
    return mismatch(`MCP-Protocol-Version header value '${headerVersion}' does not match body value '${bodyVersion}'`);
  }
  const version = bodyVersion ?? headerVersion ?? MODERN_VERSION;
  if (!MODERN_VERSIONS.includes(version)) {
    return {
      era: "error",
      status: 400,
      code: MODERN_ERRORS.unsupportedProtocolVersion,
      message: "Unsupported protocol version",
      data: { supported: [...MODERN_VERSIONS], requested: version },
    };
  }

  const methodHeader = headers.get("mcp-method");
  if (methodHeader !== null && methodHeader !== method) {
    return mismatch(`Mcp-Method header value '${methodHeader}' does not match body value '${method}'`);
  }
  const field = NAMED[method];
  const nameHeader = headers.get("mcp-name");
  if (field && nameHeader !== null) {
    const decoded = decodeHeaderValue(nameHeader);
    const body = params[field];
    if (decoded === null || typeof body !== "string" || decoded !== body) {
      return mismatch(`Mcp-Name header value does not match body ${field}`);
    }
  }

  return {
    era: "modern",
    request: {
      version,
      clientCapabilities: record(meta?.[META_KEYS.clientCapabilities]) ?? {},
      clientInfo: record(meta?.[META_KEYS.clientInfo]),
    },
  };
}

function mismatch(message: string): EraDecision {
  return { era: "error", status: 400, code: MODERN_ERRORS.headerMismatch, message: `Header mismatch: ${message}` };
}

export type Implementation = {
  name: string;
  version: string;
  title?: string;
  description?: string;
  websiteUrl?: string;
  icons?: { src: string; mimeType?: string; sizes?: string[]; theme?: "light" | "dark" }[];
};

export function completeResult(result: Row, serverInfo: Implementation): Row {
  const meta = record(result._meta) ?? {};
  return {
    ...result,
    resultType: typeof result.resultType === "string" ? result.resultType : "complete",
    _meta: { ...meta, [META_KEYS.serverInfo]: serverInfo },
  };
}

export function cacheable(result: Row, ttlMs: number, cacheScope: "public" | "private"): Row {
  return { ...result, ttlMs: Math.max(0, Math.round(ttlMs)), cacheScope };
}

export function canElicitForm(capabilities: Row): boolean {
  const elicitation = record(capabilities.elicitation);
  if (!elicitation) return false;
  return Object.keys(elicitation).length === 0 || record(elicitation.form) !== null;
}

export function canUseOpenAIForms(capabilities: Row): boolean {
  const extensions = record(capabilities.extensions);
  const openai = record(extensions?.["openai/elicitation"]);
  return !!openai && record(openai.form) !== null;
}

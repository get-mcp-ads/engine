export const UI_EXTENSION = "io.modelcontextprotocol/ui";

export const UI_MIME_TYPE = "text/html;profile=mcp-app";

const CAPABILITIES_KEY = "io.modelcontextprotocol/clientCapabilities";

export type ClientSupport = {
  ui: boolean;
  modern?: {
    capabilities: Record<string, unknown>;
    inputResponses?: unknown;
    requestState?: unknown;
    locale?: string;
  };
};

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function clientSupport(params: Record<string, unknown>, previous: ClientSupport = { ui: false }): ClientSupport {
  const meta = record(params._meta);
  const capabilities = record(meta?.[CAPABILITIES_KEY]) ?? record(params.capabilities);
  if (!capabilities) return previous;
  const extensions = record(capabilities?.extensions);
  const ui = record(extensions?.[UI_EXTENSION]);
  return { ui: !!ui && Array.isArray(ui.mimeTypes) && ui.mimeTypes.includes(UI_MIME_TYPE) };
}

export function declaredCapabilities(capabilities: Record<string, unknown> | undefined): { keys: string[]; extensions: Record<string, string[]> } | null {
  if (!capabilities) return null;
  const extensions: Record<string, string[]> = {};
  const declared = record(capabilities.extensions);
  for (const [name, value] of Object.entries(declared ?? {}).slice(0, 12)) {
    const entry = record(value);
    const mimeTypes = Array.isArray(entry?.mimeTypes) ? entry.mimeTypes.filter((m): m is string => typeof m === "string").slice(0, 6) : [];
    extensions[name.slice(0, 80)] = mimeTypes.length ? mimeTypes.map((m) => m.slice(0, 80)) : Object.keys(entry ?? {}).slice(0, 6);
  }
  return { keys: Object.keys(capabilities).slice(0, 12).map((k) => k.slice(0, 60)), extensions };
}

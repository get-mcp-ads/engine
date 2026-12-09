export const RESULT_SCHEMA = {
  type: "object" as const,
  properties: {
    result: {
      description: "JSON, text or MCP content blocks; provider fields depend on the query.",
      type: ["object", "array", "string", "number", "boolean", "null"],
    },
  },
  required: ["result"],
  additionalProperties: true,
};

export type ToolAnnotations = {
  title?: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
};

export function toolAnnotations(write: boolean): ToolAnnotations {
  return { readOnlyHint: !write, destructiveHint: write, idempotentHint: !write, openWorldHint: true };
}

export const INLINE_RESULT = "See the other fields: this structured content is the result.";

export function structuredResult<T extends { content: unknown[]; isError?: boolean; structuredContent?: Record<string, unknown> }>(value: T, inline = false): T {
  if (inline && value.structuredContent && typeof value.structuredContent === "object" && !Array.isArray(value.structuredContent))
    return { ...value, structuredContent: { ...value.structuredContent, result: INLINE_RESULT } };
  let result: unknown = value.content;
  let content = value.content;
  const first = value.content[0] as { type?: string; text?: string } | undefined;
  if (value.content.length === 1 && first?.type === "text" && typeof first.text === "string") {
    result = first.text;
    try {
      result = JSON.parse(first.text);
      const compact = result !== null && typeof result === "object" ? minifyJson(first.text) : first.text;
      if (compact !== first.text) content = [{ ...first, text: compact }, ...value.content.slice(1)];
    } catch { }
  }
  return { ...value, content, structuredContent: { ...value.structuredContent, result } };
}

export function minifyJson(json: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (inString) {
      out += c;
      if (c === "\\") out += json[++i] ?? "";
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c !== " " && c !== "\n" && c !== "\r" && c !== "\t") out += c;
  }
  return out;
}

export function routedResult<T extends { content: unknown[]; isError?: boolean; structuredContent?: Record<string, unknown> }>(value: T): T {
  const sc = value.structuredContent;
  const object = !!sc && typeof sc === "object" && !Array.isArray(sc);
  if (object && Object.hasOwn(sc, "result")) return value;
  const own = object && Object.keys(sc).some((key) => key !== "workspace");
  return structuredResult(value, own);
}

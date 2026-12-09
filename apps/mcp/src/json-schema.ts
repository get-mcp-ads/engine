import { z } from "zod";

type Json = Record<string, unknown>;

const SAFE = Number.MAX_SAFE_INTEGER;

const built = new WeakMap<object, Json>();

export function builtOnce(owner: object, build: () => Json): Json {
  let json = built.get(owner);
  if (!json) built.set(owner, (json = build()));
  return json;
}

export function withLazyInputSchema<T extends { inputSchema?: unknown }, S extends Json>(tool: T, build: () => S): Omit<T, "inputSchema"> & { inputSchema: S } {
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(tool)) {
    if (key === "inputSchema") Object.defineProperty(copy, key, { enumerable: true, configurable: true, get: () => builtOnce(copy, build) });
    else copy[key] = (tool as Record<string, unknown>)[key];
  }
  return copy as Omit<T, "inputSchema"> & { inputSchema: S };
}

export function zodToJsonSchema(schema: z.ZodType, _options?: { $refStrategy?: "none" }): Json {
  return normalize(convert(schema)) as Json;
}

function convert(schema: z.ZodType): Json {
  return z.toJSONSchema(schema, { target: "draft-7", io: "input", unrepresentable: "any", reused: "inline", cycles: "ref", override: overrides }) as Json;
}

type StringCheck = { _zod: { def: { check?: string; format?: string; prefix?: string; suffix?: string } } };

type Override = { zodSchema: unknown; jsonSchema: Json };

function overrides(ctx: Override): void {
  const def = (ctx.zodSchema as { _zod?: { def?: { type?: string; defaultValue?: unknown } } })._zod?.def;
  if (def?.type === "default" && !("default" in ctx.jsonSchema) && def.defaultValue !== undefined) ctx.jsonSchema.default = JSON.parse(JSON.stringify(def.defaultValue));
  stringFormats(ctx);
  safeIntegers(ctx);
  pipes(ctx);
  orderHints(ctx);
}

const ORDER = "x-order";
const META = "x-meta";

type Check = { _zod: { def: { check?: string; format?: string; inclusive?: boolean } } };

function orderHints(ctx: Override): void {
  const zod = ctx.zodSchema as { description?: string; _zod?: { def?: { type?: string; checks?: Check[]; innerType?: { description?: string } } } };
  const def = zod._zod?.def;
  if (!def) return;
  if (def.type === "default" && !zod.description && descriptionOf(def.innerType as z.ZodType)) ctx.jsonSchema[META] = "description-first";
  if (def.type !== "string" && def.type !== "number") return;
  const order: string[] = [];
  let safe = 0;
  for (const check of def.checks ?? []) {
    const d = check._zod.def;
    if (d.check === "min_length") order.push("minLength");
    else if (d.check === "max_length") order.push("maxLength");
    else if (d.check === "length_equals") order.push("minLength", "maxLength");
    else if (d.check === "string_format") order.push(["regex", "starts_with", "ends_with", "includes"].includes(d.format ?? "") ? "pattern" : "format");
    else if (d.check === "greater_than") order.push(d.inclusive ? "minimum" : "exclusiveMinimum");
    else if (d.check === "less_than") order.push(d.inclusive ? "maximum" : "exclusiveMaximum");
    else if (d.check === "multiple_of") order.push("multipleOf");
    else if (d.check === "number_format" && d.format === "safeint" && ++safe === 2) order.push("minimum", "maximum");
  }
  if (order.length) ctx.jsonSchema[ORDER] = order;
}

const STRUCTURE: Record<string, string[]> = {
  object: ["properties", "required", "additionalProperties"],
  array: ["items", "minItems", "maxItems"],
};

function reorder(node: Json): Json {
  const hint = Array.isArray(node[ORDER]) ? (node[ORDER] as string[]) : [];
  const meta = node[META];
  delete node[ORDER];
  delete node[META];
  const type = typeof node.type === "string" ? node.type : "";
  const tail = meta === "description-first" ? ["description", "default"] : ["default", "description"];
  const keys = Object.keys(node);
  const structure = type === "array" && Array.isArray(node.items) ? ["minItems", "maxItems", "items"] : STRUCTURE[type] ?? [];
  const head = ["type", ...structure, ...hint].filter((k, i, all) => k in node && all.indexOf(k) === i && !tail.includes(k));
  const middle = keys.filter((k) => !head.includes(k) && !tail.includes(k));
  const out: Json = {};
  for (const key of [...head, ...middle, ...tail.filter((k) => k in node)]) out[key] = node[key];
  return out;
}

function pipes(ctx: Override): void {
  const def = (ctx.zodSchema as { _zod?: { def?: { type?: string; in?: z.ZodType; out?: z.ZodType } } })._zod?.def;
  if (def?.type !== "pipe" || !def.in || !def.out || def.in instanceof z.ZodTransform || def.out instanceof z.ZodTransform) return;
  const { $schema: _in, ...input } = ctx.jsonSchema;
  const { $schema: _out, ...output } = convert(def.out);
  for (const key of Object.keys(ctx.jsonSchema)) delete ctx.jsonSchema[key];
  ctx.jsonSchema.allOf = [input, output];
}

function safeIntegers(ctx: Override): void {
  const def = (ctx.zodSchema as { _zod?: { def?: { type?: string; checks?: StringCheck[] } } })._zod?.def;
  if (def?.type !== "number" || ctx.jsonSchema.type !== "integer") return;
  const safe = (def.checks ?? []).filter((c) => c._zod.def.check === "number_format" && c._zod.def.format === "safeint").length;
  if (safe > 1) return;
  if (ctx.jsonSchema.minimum === -SAFE) delete ctx.jsonSchema.minimum;
  if (ctx.jsonSchema.maximum === SAFE) delete ctx.jsonSchema.maximum;
}

function stringFormats(ctx: Override): void {
  const def = (ctx.zodSchema as { _zod?: { def?: { type?: string; checks?: StringCheck[] } } })._zod?.def;
  if (def?.type !== "string" || !def.checks?.length) return;
  const formats = def.checks.map((c) => c._zod.def).filter((d) => d.check === "string_format");
  const affixes = formats.filter((d) => d.format === "starts_with" || d.format === "ends_with");
  if (!affixes.length) return;
  const rest = formats.filter((d) => d.format !== "starts_with" && d.format !== "ends_with");
  if (rest.some((d) => d.format === "url")) ctx.jsonSchema.format = "uri";
  else if (!rest.length) delete ctx.jsonSchema.format;
  const patterns = affixes.map((d) => d.format === "starts_with" ? `^${escape(d.prefix ?? "")}` : `${escape(d.suffix ?? "")}$`);
  if (patterns.length === 1) ctx.jsonSchema.pattern = patterns[0];
  else {
    delete ctx.jsonSchema.pattern;
    ctx.jsonSchema.allOf = patterns.map((pattern) => ({ pattern }));
  }
}

function escape(text: string): string {
  return text.replace(/[^a-zA-Z0-9]/g, "\\$&");
}

const MAPS = new Set(["properties", "patternProperties", "definitions", "$defs"]);

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (!value || typeof value !== "object") return value;
  const out: Json = {};
  for (const [key, inner] of Object.entries(value)) {
    out[key] = MAPS.has(key) && inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).map(([name, schema]) => [name, normalize(schema)]))
      : normalize(inner);
  }
  if (typeof out.format === "string" && out.format !== "uri" && typeof out.pattern === "string") delete out.pattern;
  if (isPlainString(out.propertyNames)) delete out.propertyNames;
  else if (out.propertyNames && typeof out.propertyNames === "object" && (out.propertyNames as Json).type === "string") delete (out.propertyNames as Json).type;
  if (Array.isArray(out.items) && out.additionalItems === false) {
    delete out.additionalItems;
    out.minItems ??= out.items.length;
    out.maxItems ??= out.items.length;
  }
  if (Array.isArray(out.oneOf) && !out.anyOf) {
    const renamed: Json = {};
    for (const [key, inner] of Object.entries(out)) renamed[key === "oneOf" ? "anyOf" : key] = inner;
    for (const key of Object.keys(out)) delete out[key];
    Object.assign(out, renamed);
  }
  if (out.type === "object" && out.properties && !("additionalProperties" in out)) out.additionalProperties = false;
  return reorder(literalUnion(out));
}

function isPlainString(value: unknown): boolean {
  return Boolean(value) && typeof value === "object" && Object.keys(value as Json).length === 1 && (value as Json).type === "string";
}

function literalUnion(schema: Json): Json {
  const members = schema.anyOf;
  if (!Array.isArray(members) || members.length < 1) return schema;
  const consts = members as Json[];
  if (!consts.every((m) => m && typeof m === "object" && "const" in m && Object.keys(m).every((k) => k === "const" || k === "type"))) return schema;
  const types = [...new Set(consts.map((m) => m.type ?? typeof m.const))];
  const { anyOf: _drop, ...rest } = schema;
  return { type: types.length === 1 ? types[0] : types, enum: consts.map((m) => m.const), ...rest };
}

export function descriptionOf(schema: z.ZodType): string | undefined {
  let current: z.ZodType | undefined = schema;
  while (current) {
    if (current.description) return current.description;
    current = current instanceof z.ZodOptional || current instanceof z.ZodNullable || current instanceof z.ZodDefault || current instanceof z.ZodPrefault ? (current.unwrap() as z.ZodType) : undefined;
  }
  return undefined;
}

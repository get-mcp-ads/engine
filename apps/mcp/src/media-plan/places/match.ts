import type { PlaceResolver } from "./index";

export type Call = Parameters<PlaceResolver["resolve"]>[0];
export type Row = Record<string, any>;
export const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function byName<T>(rows: T[], name: (r: T) => string, value: string): T[] {
  const v = norm(value), exact = rows.filter(r => norm(name(r)) === v);
  return exact.length ? exact : rows.filter(r => ` ${norm(name(r))} `.includes(` ${v} `));
}
export const ISO_REGION = /^([A-Za-z]{2})-([A-Za-z0-9]{1,3})$/;
export function body(r: unknown): Row {
  const x = r as { isError?: boolean; structuredContent?: { result?: unknown }; content?: { text?: string }[] };
  const text = x?.content?.[0]?.text;
  if (x?.isError) throw new Error(`lookup refused: ${String(text ?? "").slice(0, 300)}`);
  const inline = x?.structuredContent?.result;
  const v = (inline && typeof inline === "object" ? inline : null) ?? (text ? JSON.parse(text) : null);
  if (!v || typeof v !== "object") throw new Error("lookup returned nothing");
  return v as Row;
}

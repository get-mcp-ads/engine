import type { LaunchPlan, Step } from "./schema";

export const MEMORY_BUDGET = 72 * 1024 * 1024;
export const IMPORT_MEMORY = 12 * 1024 * 1024;
export const BINARY_COPIES = 7;
export const SNAPCHAT_PART = 8 * 1024 * 1024, SNAPCHAT_COPIES = 3;
export const HOLD_LIMIT_MS = 15 * 60_000;

export class MemoryBusy extends Error {
  constructor() { super("Media memory in this Worker is busy; the work is retried shortly."); }
}

type Waiter = { bytes: number; go: () => void; timer?: ReturnType<typeof setTimeout> };
let used = 0;
const waiting: Waiter[] = [];
const held = new Set<{ bytes: number; at: number }>();

function reclaim(now = Date.now()) {
  for (const h of held) if (now - h.at > HOLD_LIMIT_MS) { held.delete(h); used -= h.bytes; }
}
function admit() {
  reclaim();
  while (waiting.length && used + waiting[0].bytes <= MEMORY_BUDGET) {
    const next = waiting.shift()!;
    if (next.timer) clearTimeout(next.timer);
    next.go();
  }
}

export async function reserveMemory(bytes: number, maxWaitMs?: number): Promise<() => void> {
  const need = Math.max(1, Math.min(MEMORY_BUDGET, Math.ceil(bytes)));
  admit();
  if (waiting.length || used + need > MEMORY_BUDGET) {
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { bytes: need, go: resolve };
      if (maxWaitMs !== undefined) waiter.timer = setTimeout(() => {
        const at = waiting.indexOf(waiter);
        if (at < 0) return;
        waiting.splice(at, 1);
        reject(new MemoryBusy());
        admit();
      }, maxWaitMs);
      waiting.push(waiter);
    });
  }
  used += need;
  const hold = { bytes: need, at: Date.now() };
  held.add(hold);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (held.delete(hold)) used -= need;
    admit();
  };
}

export async function withMemory<T>(bytes: number, work: () => Promise<T>, maxWaitMs?: number): Promise<T> {
  const release = await reserveMemory(bytes, maxWaitMs);
  try { return await work(); } finally { release(); }
}

export function stepMemory(plan: LaunchPlan, step: Step): number {
  const binary = new Set<string>(), url = new Set<string>();
  const visit = (v: unknown): void => {
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (typeof o.$asset === "string") (o.field === "bytesBase64" ? binary : o.field === "url" ? url : new Set()).add(o.$asset);
    Object.values(o).forEach(visit);
  };
  visit(step.arguments);
  const size = (id: string, fallback: number) => plan.assets.find(a => a.id === id)?.frozen?.byteLength ?? fallback;
  let bytes = [...binary].reduce((n, id) => n + size(id, 5 * 1024 * 1024) * BINARY_COPIES, 0);
  if (/^snapchat_upload_frozen_(part|image)$/.test(step.tool)) bytes += [...url].reduce((n, id) => n + Math.min(SNAPCHAT_PART, size(id, SNAPCHAT_PART)) * SNAPCHAT_COPIES, 0);
  return bytes;
}

export const memoryInUse = () => ({ used, waiting: waiting.length });

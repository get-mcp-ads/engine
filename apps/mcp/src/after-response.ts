import { AsyncLocalStorage } from "node:async_hooks";

type Deferral = (work: Promise<unknown>) => void;

const scope = new AsyncLocalStorage<Deferral>();

export function withAfterResponse<T>(ctx: { waitUntil(work: Promise<unknown>): void } | undefined, run: () => Promise<T>): Promise<T> {
  if (!ctx || typeof ctx.waitUntil !== "function") return run();
  return scope.run((work) => ctx.waitUntil(work), run);
}

export async function afterResponse(work: Promise<unknown>): Promise<void> {
  const settled = work.then(() => undefined, (error) => console.warn("[after-response]", error instanceof Error ? error.message : String(error)));
  const defer = scope.getStore();
  if (defer) defer(settled);
  else await settled;
}

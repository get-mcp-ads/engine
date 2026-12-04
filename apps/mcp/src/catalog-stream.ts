export function catalogueStream(version: string, previous: string | null, headers: Record<string, string>, signal?: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let abort: (() => void) | undefined;
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        if (closed) return;
        closed = true;
        if (timer !== undefined) clearTimeout(timer);
        if (abort) signal?.removeEventListener("abort", abort);
        controller.close();
      };
      abort = close;
      controller.enqueue(encoder.encode(`retry: 1000\nid: ${version}:${crypto.randomUUID()}\ndata:\n\n`));
      if (previous !== version) controller.enqueue(encoder.encode(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })}\n\n`,
      ));
      timer = setTimeout(close, 25_000);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) close();
    },
    cancel() {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      if (abort) signal?.removeEventListener("abort", abort);
    },
  });
  return new Response(body, { headers: { ...headers, "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" } });
}

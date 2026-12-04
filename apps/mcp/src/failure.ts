function wantsHtml(request: Request): boolean {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

function incidentId(): string {
  return crypto.randomUUID().slice(0, 8);
}

export function failureResponse(request: Request, error: unknown): Response {
  const id = incidentId();
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(`[worker:${id}]`, detail, error instanceof Error ? error.stack : "");

  const headers: Record<string, string> = {
    "retry-after": "2",
    "cache-control": "no-store",
  };

  if (!wantsHtml(request)) {
    return new Response(
      JSON.stringify({
        error: "server_error",
        error_description:
          "The gateway failed to handle this request. It is usually transient. Retry in a moment.",
        incident: id,
        retryable: true,
      }),
      { status: 503, headers: { ...headers, "content-type": "application/json; charset=utf-8" } },
    );
  }

  const url = new URL(request.url);
  const safeUrl = url.toString().replace(/[<>"]/g, "");

  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Something went wrong · get mcp ads</title>
<style>
  :root { color-scheme: light dark; }
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
    padding:32px; background:#fff; color:#0a0a0a;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; }
  @media (prefers-color-scheme: dark) { body { background:#0a0a0a; color:#fafafa; } }
  main { max-width:30rem; }
  h1 { font-size:1.4rem; font-weight:500; letter-spacing:-.02em; margin:0 0 .75rem; }
  p { font-size:.95rem; line-height:1.55; margin:0 0 1rem; opacity:.78; }
  a.retry { display:inline-block; padding:.7rem 1.1rem; border-radius:6px; text-decoration:none;
    background:#0a0a0a; color:#fff; font-size:.95rem; }
  @media (prefers-color-scheme: dark) { a.retry { background:#fafafa; color:#0a0a0a; } }
  .meta { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:.75rem; opacity:.55;
    margin-top:1.75rem; }
  .meta a { color:inherit; }
</style></head><body><main>
  <h1>Something went wrong on our side</h1>
  <p>This request did not complete. It is usually transient, and trying again is the right
     first move. Nothing was changed on your advertising accounts.</p>
  <p><a class="retry" href="${safeUrl}">Try again</a></p>
  <p class="meta">Incident ${id}</p>
</main></body></html>`,
    { status: 503, headers: { ...headers, "content-type": "text/html; charset=utf-8" } },
  );
}

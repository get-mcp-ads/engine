import { auth } from "@/lib/auth";
import { dataAuthorization, dataOrigin, sameOrigin } from "@/lib/data-api";

export const runtime = "nodejs";
export const maxDuration = 60;
async function proxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const session = await auth();
  if (!session.userId)
    return Response.json(
      { error: { message: "Sign in to use Data." } },
      { status: 401 },
    );
  if (request.method !== "GET" && !sameOrigin(request))
    return Response.json(
      { error: { message: "This request must originate from the dashboard." } },
      { status: 403 },
    );
  const { path } = await context.params;
  if (path.some((p) => !/^[-\w.]+$/.test(p)))
    return Response.json(
      { error: { message: "Invalid path." } },
      { status: 400 },
    );
  if (Number(request.headers.get("content-length")) > 128 * 1024)
    return new Response(null, { status: 413 });
  try {
    const headers = new Headers({ Authorization: await dataAuthorization() });
    for (const key of ["content-type", "idempotency-key", "prefer"]) {
      const value = request.headers.get(key);
      if (value) headers.set(key, value);
    }
    const body = request.method === "GET" ? undefined : await request.text();
    if (body && new TextEncoder().encode(body).length > 128 * 1024)
      return new Response(null, { status: 413 });
    const response = await fetch(
      `${dataOrigin()}/v1/${path.join("/")}${new URL(request.url).search}`,
      {
        method: request.method,
        headers,
        body,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(55000),
      },
    );
    const output = new Headers({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    for (const key of [
      "content-type",
      "content-disposition",
      "retry-after",
      "x-request-id",
    ]) {
      const value = response.headers.get(key);
      if (value) output.set(key, value);
    }
    return new Response(response.body, {
      status: response.status,
      headers: output,
    });
  } catch {
    return Response.json(
      {
        error: {
          message: "Data is temporarily unavailable. Please retry shortly.",
        },
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE };

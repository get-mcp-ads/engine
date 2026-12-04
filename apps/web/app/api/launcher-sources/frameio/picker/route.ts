import { auth } from "@/lib/auth";
import { sameOrigin } from "@/lib/data-api";
import { requireWorkspace } from "@/lib/workspace";
import { frameioPickerAction } from "@/lib/launcher/frameio-picker";
import { PickerError } from "@/lib/launcher/source-credentials";

export const maxDuration = 300;

export async function POST(request: Request) {
  const reply = (value: unknown, status = 200, retryAfterSeconds?: number) => Response.json(value, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...(retryAfterSeconds !== undefined ? { "Retry-After": String(retryAfterSeconds) } : {}),
    },
  });
  const session = await auth();
  if (!session.userId) return reply({ error: "Sign in to select media." }, 401);
  if (!sameOrigin(request)) return reply({ error: "Invalid request origin." }, 403);
  try {
    const body = await request.text();
    if (body.length > 64000)
      return reply({ error: "Selection request is too large." }, 413);
    const result = await frameioPickerAction(await requireWorkspace(), session.userId, JSON.parse(body));
    return reply(result);
  } catch (error) {
    return reply({
      error: error instanceof PickerError
        ? error.message
        : "Frame.io could not complete this selection. Please retry.",
      ...(error instanceof PickerError && error.code ? {
        code: error.code,
        ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds, retryAt: error.retryAt } : {}),
      } : {}),
    }, error instanceof PickerError ? error.status : 400, error instanceof PickerError ? error.retryAfterSeconds : undefined);
  }
}

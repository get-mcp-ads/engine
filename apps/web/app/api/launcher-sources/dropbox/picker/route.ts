import { auth } from "@/lib/auth";
import { sameOrigin } from "@/lib/data-api";
import { requireWorkspace } from "@/lib/workspace";
import { dropboxPickerAction } from "@/lib/launcher/dropbox-picker";
import { PickerError } from "@/lib/launcher/source-credentials";
export const maxDuration = 300;
export async function POST(request: Request) {
  const reply = (value: unknown, status = 200) =>
    Response.json(value, {
      status,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  const session = await auth();
  if (!session.userId) return reply({ error: "Sign in to select media." }, 401);
  if (!sameOrigin(request))
    return reply({ error: "Invalid request origin." }, 403);
  try {
    const body = await request.text();
    if (body.length > 64000)
      return reply({ error: "Selection request is too large." }, 413);
    const result=await dropboxPickerAction(await requireWorkspace(),session.userId,JSON.parse(body));
    return reply(result);
  } catch (error) {
    return reply(
      {
        error:
          error instanceof PickerError
            ? error.message
            : "Dropbox could not complete this selection. Please retry.",
      },
      error instanceof PickerError ? error.status : 400,
    );
  }
}

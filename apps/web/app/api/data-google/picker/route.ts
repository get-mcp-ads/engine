import { auth } from "@/lib/auth";
import { z } from "zod";
import { DataError } from "@get-mcp-ads/data";
import {
  googleAccessToken,
  googleRequest,
  GOOGLE_SCOPES,
} from "@get-mcp-ads/data/google";
import {
  dataSql,
  dataAuthorization,
  dataOrigin,
  sameOrigin,
} from "@/lib/data-api";
import { requireWorkspace } from "@/lib/workspace";
export const maxDuration = 60;
const input = z
  .object({
    id: z.string().guid(),
    revision: z.number().int().positive(),
    connection_id: z.string().guid(),
    action: z.enum(["token", "select", "connect"]),
    file_id: z
      .string()
      .regex(/^[\w-]{15,200}$/)
      .optional(),
  })
  .strict();
export async function POST(request: Request) {
  const reply = (data: unknown, status = 200) =>
    Response.json(data, {
      status,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  if (!(await auth()).userId)
    return reply({ error: { message: "Sign in to continue." } }, 401);
  if (!sameOrigin(request))
    return reply({ error: { message: "Invalid request origin." } }, 403);
  const w = await requireWorkspace();
  if (w.permission !== "write")
    return reply(
      { error: { message: "A workspace administrator must connect Google." } },
      403,
    );
  try {
    const text = await request.text();
    if (text.length > 4096)
      return reply({ error: { message: "Request too large." } }, 413);
    const a = input.parse(JSON.parse(text));
    const authorization = await dataAuthorization();
    const current = await fetch(`${dataOrigin()}/v1/sheet-exports/${a.id}`, {
      headers: { Authorization: authorization },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!current.ok)
      return reply(
        { error: { message: "This export is unavailable." } },
        current.status,
      );
    const saved = await current.json();
    if (
      saved.export.revision !== a.revision ||
      saved.export.state === "archived"
    )
      return reply(
        { error: { message: "The export changed. Reload this page." } },
        409,
      );
    const [connection] = await dataSql<{
      scopes: string[];
    }>`SELECT scopes FROM data_google_connections WHERE org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND id=${a.connection_id} AND revoked_at IS NULL`;
    if (
      !connection ||
      !GOOGLE_SCOPES.sheets.every((s) => connection.scopes.includes(s))
    )
      return reply({ error: { message: "Connect Google Sheets first." } }, 403);
    if (a.action === "token") {
      if (connection.scopes.some((s) => s !== GOOGLE_SCOPES.sheets[0]))
        return reply(
          {
            error: {
              message:
                "Connect Google Sheets again to enable the file picker with limited permissions.",
            },
          },
          403,
        );
      const accessToken = await googleAccessToken(
        dataSql,
        {
          TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
          DATA_GOOGLE_CLIENT_ID: process.env.DATA_GOOGLE_CLIENT_ID,
          DATA_GOOGLE_CLIENT_SECRET: process.env.DATA_GOOGLE_CLIENT_SECRET,
        },
        { orgId: w.orgId },
        a.connection_id,
      );
      return reply({ accessToken });
    }
    const config = {
      ...saved.export.config,
      google_connection_id: a.connection_id,
    };
    if (a.action === "select") {
      if (!a.file_id)
        return reply({ error: { message: "Select a spreadsheet." } }, 400);
      const token = await googleAccessToken(
        dataSql,
        {
          TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
          DATA_GOOGLE_CLIENT_ID: process.env.DATA_GOOGLE_CLIENT_ID,
          DATA_GOOGLE_CLIENT_SECRET: process.env.DATA_GOOGLE_CLIENT_SECRET,
        },
        { orgId: w.orgId },
        a.connection_id,
      );
      const file = await googleRequest(
        token,
        "drive",
        `/drive/v3/files/${encodeURIComponent(a.file_id)}?fields=id,mimeType,capabilities(canEdit)`,
      );
      if (
        file.mimeType !== "application/vnd.google-apps.spreadsheet" ||
        !file.capabilities?.canEdit
      )
        return reply(
          { error: { message: "Select a Google spreadsheet you can edit." } },
          403,
        );
      config.target = {
        ...config.target,
        type: "existing",
        spreadsheet_id: a.file_id,
        replace_existing_tab:
          config.target.spreadsheet_id === a.file_id &&
          config.target.replace_existing_tab,
      };
    }
    const updated = await fetch(
      `${dataOrigin()}/v1/sheet-exports/${a.id}/update`,
      {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ revision: a.revision, config }),
        signal: AbortSignal.timeout(20000),
      },
    );
    const result = await updated.json();
    return reply(
      updated.ok ? { saved: true, revision: result.export.revision } : result,
      updated.status,
    );
  } catch (error) {
    return reply(
      {
        error: {
          message:
            error instanceof DataError
              ? error.message
              : error instanceof z.ZodError
                ? "Invalid export settings."
                : "Google could not complete this action. Please retry.",
        },
      },
      error instanceof DataError ? error.status : 400,
    );
  }
}

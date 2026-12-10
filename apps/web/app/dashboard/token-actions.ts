"use server";

import { WorkspaceError } from "@get-mcp-ads/db/workspaces";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import {
  AccessTokenError,
  createAccessToken,
  parseNewAccessToken,
  revokeAccessToken,
  type AccessTokenRecord,
} from "@/lib/access-tokens";
import { can } from "@/lib/permissions";
import { requireWorkspace } from "@/lib/workspace";
import { workspaceSql } from "@/lib/workspace-db";

export type CreateTokenResult =
  | { ok: true; token: string; record: AccessTokenRecord }
  | { ok: false; error: string };

export type RevokeTokenResult = { ok: true } | { ok: false; error: string };

function refusal(error: unknown): string {
  if (error instanceof AccessTokenError || error instanceof WorkspaceError) return error.message;
  console.error("[access-tokens]", error instanceof Error ? error.message : String(error));
  return "Something went wrong. Try again.";
}

export async function createAccessTokenAction(input: {
  name: string;
  allWorkspaces: boolean;
  workspaceIds: string[];
  write: boolean;
  expiry: string;
}): Promise<CreateTokenResult> {
  await auth.protect();
  try {
    const workspace = await requireWorkspace();
    if (!can(workspace.role, "useGateway")) return { ok: false, error: "Your role cannot connect assistants." };
    const parsed = parseNewAccessToken(input);
    const created = await createAccessToken(workspaceSql, {
      ...parsed,
      orgId: workspace.orgId,
      userId: workspace.userId,
    });
    revalidatePath("/dashboard");
    return { ok: true, ...created };
  } catch (error) {
    return { ok: false, error: refusal(error) };
  }
}

export async function revokeAccessTokenAction(id: string): Promise<RevokeTokenResult> {
  await auth.protect();
  try {
    const workspace = await requireWorkspace();
    const revoked = await revokeAccessToken(workspaceSql, workspace.orgId, workspace.userId, id);
    revalidatePath("/dashboard");
    return revoked ? { ok: true } : { ok: false, error: "This token is already revoked." };
  } catch (error) {
    return { ok: false, error: refusal(error) };
  }
}

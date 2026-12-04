import { z } from "zod";
import { workspaceSql } from "./workspace-db";

export const workspaceGrantsSchema = z
  .array(
    z.object({
      workspaceId: z.string().guid(),
      permission: z.enum(["read", "write"]),
    }),
  )
  .max(1000)
  .refine(
    (g) => new Set(g.map((x) => x.workspaceId)).size === g.length,
    "Select each workspace once.",
  );
export type WorkspaceGrant = z.infer<typeof workspaceGrantsSchema>[number];
export type TeamWorkspace = { id: string; name: string };
export function parseInviteEmails(raw: string): string[] {
  const emails = [
    ...new Set(
      raw
        .trim()
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map((e) => e.toLowerCase()),
    ),
  ];
  return z
    .array(
      z
        .string()
        .email("Enter valid email addresses separated by commas or new lines.")
        .max(254),
    )
    .min(1, "Enter at least one email address.")
    .max(50, "Invite up to 50 people at a time.")
    .parse(emails);
}
export async function validateWorkspaceGrants(
  orgId: string,
  plan: string,
  grants: WorkspaceGrant[],
) {
  workspaceGrantsSchema.parse(grants);
  const allowed = await workspaceSql<{
    id: string;
  }>`SELECT id FROM workspaces WHERE org_id=${orgId} AND archived_at IS NULL AND (${plan}='enterprise' OR is_default)`;
  if (grants.some((g) => !allowed.some((w) => w.id === g.workspaceId)))
    throw new Error("Select active workspaces from this organization.");
}

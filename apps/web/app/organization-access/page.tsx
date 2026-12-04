import { auth } from "@/lib/auth";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { signOutAction } from "@/lib/auth/actions";
import { listWorkspaces } from "@/lib/workspace";
import { workspaceSql } from "@/lib/workspace-db";

export const metadata: Metadata = {
  title: "Organization access",
  robots: { index: false, follow: false },
};

export default async function OrganizationAccessPage() {
  const { userId } = await auth.protect();
  const [user] = await workspaceSql<{ id: string; awaiting_invitation: boolean }>`
    SELECT u.id, EXISTS (
      SELECT 1 FROM invitations i WHERE lower(i.email)=lower(trim(u.email))
        AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
    ) AS awaiting_invitation
    FROM users u WHERE u.clerk_user_id=${userId}`;
  if (user && (await listWorkspaces(user.id)).length) redirect("/dashboard");

  return (
    <AuthShell statement="Your organization." note="Your account stays attached to your team.">
      <h1 className="type-app-title text-balance">{user?.awaiting_invitation ? "Accept your invitation" : "Organization access is unavailable"}</h1>
      <p className="text-body mt-2.5 text-pretty text-muted-foreground">
        {user?.awaiting_invitation
          ? "Open the invitation link you were given to join your organization. After you accept, you will arrive in your team's workspace. "
          : "Ask your organization owner to check your membership. "}
      </p>
      <div className="mt-7 flex flex-wrap gap-2.5">
        <Button variant="brand" size="lg" asChild><Link href="/dashboard">Try again</Link></Button>
        <form action={signOutAction}><Button type="submit" variant="outline" size="lg">Sign out</Button></form>
      </div>
    </AuthShell>
  );
}

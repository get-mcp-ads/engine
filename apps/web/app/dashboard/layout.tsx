import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { AppSidebar } from "@/components/app/app-sidebar";
import { AppSurface } from "@/components/app/app-surface";
import { AppTopbar } from "@/components/app/app-topbar";
import type { PlatformMarkId } from "@/components/brand/platform-mark";
import { SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { auth, currentUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { MCP_PUBLIC_URL, SOURCES } from "@/lib/site";
import { listInvitations } from "@/lib/team";
import { heldSource } from "@/lib/unlisted-sources";
import { listClientWorkspaces, listConnections, listWorkspaces, requireWorkspace } from "@/lib/workspace";

export const metadata: Metadata = {
  title: { default: "Dashboard", template: "%s · Get MCP Ads" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#08080a",
  colorScheme: "dark",
};

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  await auth.protect();
  const workspace = await requireWorkspace();
  const manages = can(workspace.role, "manageMembers");

  const [user, organizations, clientWorkspaces, connections, invitations, cookieStore] = await Promise.all([
    currentUser(),
    listWorkspaces(workspace.userId),
    listClientWorkspaces(workspace.orgId, workspace.userId),
    listConnections(workspace.orgId, workspace.workspaceId),
    manages ? listInvitations(workspace.orgId) : Promise.resolve([]),
    cookies(),
  ]);

  const reached = connections.filter((c) => c.status === "active" && c.accountIds.length > 0);
  const pending = invitations.filter((i) => i.status === "pending").length;
  const email = user?.primaryEmailAddress?.emailAddress ?? "";
  const identity = user
    ? { name: user.fullName || email.split("@")[0] || "Your account", email, initials: (user.firstName?.trim()[0] ?? email[0] ?? "?").toUpperCase() }
    : undefined;
  const defaultOpen = cookieStore.get("sidebar_state")?.value !== "false";

  return (
    <AppSurface>
      <SidebarProvider defaultOpen={defaultOpen}>
        <AppSidebar
          active={{ orgId: workspace.orgId, orgName: workspace.orgName, role: workspace.role, workspaceName: workspace.workspaceName, workspaceId: workspace.workspaceId }}
          organizations={organizations}
          workspaces={clientWorkspaces}
          enterprise
          planLabel="Self-hosted"
          endpoint={MCP_PUBLIC_URL}
          badges={{
            "/dashboard/sources": `${reached.length}/${SOURCES.length}`,
            "/dashboard/team": pending > 0 ? String(pending) : undefined,
          }}
          connected={{
            sources: reached.map((c) => ({ id: c.platform as PlatformMarkId, name: heldSource(c.platform)?.name ?? c.platform })),
            accounts: connections.reduce((n, c) => n + c.accountIds.length, 0),
          }}
          identity={identity}
        />
        <div className="relative flex w-full min-w-0 flex-1 flex-col bg-background">
          <AppTopbar orgName={workspace.orgName} />
          <main id="main" className="flex-1">
            <div className="mx-auto w-full max-w-[1120px] px-5 pt-8 pb-16 sm:px-8 sm:pt-10 sm:pb-20">{children}</div>
          </main>
        </div>
        <Toaster position="bottom-right" theme="dark" />
      </SidebarProvider>
    </AppSurface>
  );
}

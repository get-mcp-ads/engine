import {
  CableIcon,
  CloudIcon,
  FileOutputIcon,
  FolderKanbanIcon,
  GaugeIcon,
  KeyRoundIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  hint: string;
};

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Gateway",
    items: [
      { href: "/dashboard", label: "Overview", icon: GaugeIcon, exact: true, hint: "The MCP endpoint and what it can reach." },
      { href: "/dashboard/sources", label: "Sources", icon: CableIcon, hint: "Connect a platform and choose which ad accounts it may answer for." },
      { href: "/dashboard/exports", label: "Exports", icon: FileOutputIcon, hint: "Connect Google Sheets and media libraries." },
      { href: "/dashboard/api-keys", label: "API keys", icon: KeyRoundIcon, hint: "Manage API access for your scripts and integrations." },
      { href: "/dashboard/cloud", label: "Cloud relay", icon: CloudIcon, hint: "Reach this instance from the official Get MCP Ads connector." },
    ],
  },
  {
    label: "Organization",
    items: [
      { href: "/dashboard/workspaces", label: "Workspaces", icon: FolderKanbanIcon, hint: "Clients, brands and workspace access." },
      { href: "/dashboard/team", label: "Team", icon: UsersIcon, hint: "Members, roles and pending invitations." },
    ],
  },
];

const ALL = NAV_GROUPS.flatMap((group) => group.items);

export function isActive(item: NavItem, pathname: string): boolean {
  return item.exact ? pathname === item.href : pathname.startsWith(item.href);
}

export function navItemFor(pathname: string): NavItem | undefined {
  return [...ALL].sort((a, b) => b.href.length - a.href.length).find((item) => isActive(item, pathname));
}

export function navLocationFor(
  pathname: string,
): { group: string; item: NavItem } | undefined {
  const item = navItemFor(pathname);
  if (!item) return undefined;
  const group = NAV_GROUPS.find((g) => g.items.includes(item));
  return group ? { group: group.label, item } : undefined;
}

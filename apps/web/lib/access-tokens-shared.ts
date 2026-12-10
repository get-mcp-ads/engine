import type { StatusState } from "@/components/app/status";

export const TOKEN_EXPIRIES = ["30", "90", "365", "never"] as const;
export type TokenExpiry = (typeof TOKEN_EXPIRIES)[number];
export const DEFAULT_TOKEN_EXPIRY: TokenExpiry = "90";

export type AccessTokenRecord = {
  id: string;
  name: string;
  allWorkspaces: boolean;
  workspaceIds: string[];
  write: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
};

export function tokenExpiry(expiry: TokenExpiry, now = new Date()): Date | null {
  if (expiry === "never") return null;
  return new Date(now.getTime() + Number(expiry) * 86_400_000);
}

const SOON_MS = 7 * 86_400_000;

export function tokenState(token: AccessTokenRecord, now = Date.now()): { text: string; dot: StatusState; attention?: boolean } {
  if (token.expiresAt && Date.parse(token.expiresAt) <= now) return { text: "Expired", dot: "off" };
  if (token.expiresAt && Date.parse(token.expiresAt) - now < SOON_MS) return { text: "Expiring soon", dot: "on", attention: true };
  return { text: "Active", dot: "on" };
}

export function tokenReach(token: Pick<AccessTokenRecord, "allWorkspaces" | "workspaceIds" | "write">, single: boolean): string {
  const access = token.write ? "Read and write" : "Read only";
  if (single) return access;
  const count = token.workspaceIds.length;
  const reach = token.allWorkspaces ? "All workspaces" : `${count} ${count === 1 ? "workspace" : "workspaces"}`;
  return `${reach} · ${access}`;
}

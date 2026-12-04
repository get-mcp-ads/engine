import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { MembershipRole } from "@get-mcp-ads/db/schema";
import { CAPABILITIES, assignableRoles, can, canActOn, capabilitiesOf, ROLE_BLURB, ROLE_LABEL } from "./permissions";

const ROLES: MembershipRole[] = ["owner", "admin", "member"];

describe("permissions", () => {
  it("gives the owner everything", () => {
    for (const capability of Object.keys(CAPABILITIES) as (keyof typeof CAPABILITIES)[]) {
      expect(can("owner", capability), capability).toBe(true);
    }
  });

  it("keeps billing and the organization for the owner alone", () => {
    for (const capability of ["manageBilling", "manageOrganisation", "manageAdmins"] as const) {
      expect(can("admin", capability), capability).toBe(false);
      expect(can("member", capability), capability).toBe(false);
    }
  });

  it("lets a member use the gateway and connect their own sources", () => {
    expect(can("member", "useGateway")).toBe(true);
    expect(can("member", "view")).toBe(true);
    expect(can("member", "connectSources")).toBe(true);
    expect(can("member", "manageConnections")).toBe(false);
    expect(can("member", "manageAccounts")).toBe(false);
    expect(can("member", "manageMembers")).toBe(false);
  });

  it("orders roles by inclusion, without exception", () => {
    const member = new Set(capabilitiesOf("member"));
    const admin = new Set(capabilitiesOf("admin"));
    const owner = new Set(capabilitiesOf("owner"));
    for (const c of member) expect(admin.has(c), c).toBe(true);
    for (const c of admin) expect(owner.has(c), c).toBe(true);
  });

  it("describes every capability and every role", () => {
    for (const [key, text] of Object.entries(CAPABILITIES)) {
      expect(text.length, key).toBeGreaterThan(20);
    }
    for (const role of ROLES) {
      expect(ROLE_LABEL[role].length, role).toBeGreaterThan(3);
      expect(ROLE_BLURB[role].length, role).toBeGreaterThan(40);
    }
  });
});

describe("who can assign what", () => {
  it("forbids an admin from cloning themselves", () => {
    expect(assignableRoles("admin")).toEqual(["member"]);
    expect(assignableRoles("owner")).toContain("admin");
  });

  it("lets nobody assign ownership", () => {
    for (const role of ROLES) expect(assignableRoles(role)).not.toContain("owner");
  });

  it("gives a member no power to assign", () => {
    expect(assignableRoles("member")).toEqual([]);
  });
});

describe("acting on a member", () => {
  it("protects the owner from everyone", () => {
    for (const role of ROLES) expect(canActOn(role, "owner"), role).toBe(false);
  });

  it("prevents two admins from removing each other", () => {
    expect(canActOn("admin", "admin")).toBe(false);
    expect(canActOn("owner", "admin")).toBe(true);
  });

  it("lets an admin manage members", () => {
    expect(canActOn("admin", "member")).toBe(true);
    expect(canActOn("member", "member")).toBe(false);
  });
});

describe("server actions check the role", () => {
  const FILES = ["app/dashboard/actions.ts", "app/dashboard/team-actions.ts"];

  it("every mutating action checks a capability", () => {
    const nude: string[] = [];
    for (const file of FILES) {
      const source = readFileSync(join(__dirname, "..", file), "utf8");
      for (const match of source.matchAll(/export async function (\w+)\s*\(/g)) {
        const name = match[1];
        const body = source.slice(match.index, source.indexOf("\n}", match.index));
        const guarded =
          /\bcan\(|\bsourceScope\(/.test(body) ||
          /inviteMember|revokeInvitation|changeRole|removeMember|leaveOrg|renameOrg|setActiveWorkspace/.test(body);
        if (!guarded) nude.push(`${file}: ${name}`);
      }
    }
    expect(nude).toEqual([]);
  });

  it("mutating functions in lib/team.ts go through assertCan", () => {
    const source = readFileSync(join(__dirname, "team.ts"), "utf8");
    for (const name of ["inviteMember", "revokeInvitation", "changeRole", "removeMember", "renameOrg"]) {
      const start = source.indexOf(`export async function ${name}`);
      expect(start, name).toBeGreaterThan(-1);
      const body = source.slice(start, source.indexOf("\n}", start));
      expect(/assertCan|canActOn/.test(body), name).toBe(true);
    }
  });
});

describe("reading query results", () => {
  it("nobody treats an execute result as an array", () => {
    const offenders: string[] = [];
    for (const file of globSync("{lib,app}/**/*.ts", { cwd: join(__dirname, "..") })) {
      if (file.endsWith(".test.ts") || file.endsWith("rows.ts")) continue;
      const text = readFileSync(join(__dirname, "..", file), "utf8");
      for (const [i, line] of text.split("\n").entries()) {
        if (/as unknown as [^;]*\[\]/.test(line) && /execute|rows/i.test(text.split("\n").slice(Math.max(0, i - 6), i + 1).join(" "))) {
          offenders.push(`${file}:${i + 1}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("what pending means", () => {
  it("an accepted invitation is no longer pending anywhere", () => {
    for (const file of ["app/dashboard/team/page.tsx", "app/dashboard/layout.tsx"]) {
      const source = readFileSync(join(__dirname, "..", file), "utf8");
      expect(source, file).not.toMatch(/filter\(\(i\) => !i\.expired\)/);
      expect(source, file).toMatch(/status === "pending"/);
    }
  });
});

describe("seat accounting", () => {
  it("keeps paid seats when a member leaves", () => {
    const actions = readFileSync(join(__dirname, "..", "app/dashboard/team-actions.ts"), "utf8");
    expect(actions).not.toContain("releaseUnused");
  });

  it("counts pending invitations in seats taken", () => {
    const source = readFileSync(join(__dirname, "team.ts"), "utf8");
    expect(source).toMatch(/FROM invitations[\s\S]{0,120}accepted_at IS NULL/);
  });
});

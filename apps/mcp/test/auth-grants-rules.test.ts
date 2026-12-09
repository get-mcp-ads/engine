import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const rules = (source: string, start: string) => {
  const from = source.indexOf(start);
  expect(from, `${start} not found`).toBeGreaterThanOrEqual(0);
  const block = source.slice(from, source.indexOf("`", from));
  return block
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^AND \(m\.role/.test(line));
};

describe("workspace rights used by bearer authentication", () => {
  it("are word for word the rules of every grant variant in workspaces.ts", () => {
    const db = read("../../../packages/db/src/workspaces.ts");
    const oauth = read("../src/oauth.ts");
    const joined = rules(oauth, "(SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.id");
    expect(joined).toHaveLength(1);
    for (const start of ["export async function workspaceAccess(", "export async function grantedWorkspaceAccess(", "async function everyWorkspaceAccess("]) {
      const own = rules(db.slice(db.indexOf(start)), "SELECT w.id,w.org_id,w.name,w.is_default,m.role,m.user_id");
      expect(own, start).toEqual(joined);
    }
    expect(oauth).toContain("WHERE w.org_id=t.org_id AND w.archived_at IS NULL");
    expect(oauth).toContain("CASE WHEN m.role IN ('owner','admin') THEN 'write' ELSE wm.permission END");
  });
});

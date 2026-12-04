import "server-only";
import { sql as query } from "drizzle-orm";
import { dashboardToken } from "@get-mcp-ads/data/crypto";
import type { Sql } from "@get-mcp-ads/data";
import { db } from "./db";
import { requireWorkspace } from "./workspace";

export const dataSql: Sql = async <T>(
  strings: TemplateStringsArray,
  ...values: unknown[]
) => {
  const fragments = strings.flatMap((part, i) =>
    i < values.length
      ? [query.raw(part), query`${values[i]}`]
      : [query.raw(part)],
  );
  const result = await db().execute(query.join(fragments, query.raw("")));
  return (Array.isArray(result) ? result : result.rows) as T[];
};
export function dataOrigin() {
  const origin = new URL(
    process.env.DATA_API_URL || "http://localhost:8788",
  );
  if (
    origin.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(origin.hostname)
  )
    throw new Error("Invalid Data API origin");
  return origin.origin;
}
export async function dataAuthorization() {
  const workspace = await requireWorkspace();
  if (!process.env.DATA_INTERNAL_SECRET)
    throw new Error("Data is not configured");
  return `Bearer ${await dashboardToken(workspace.orgId, workspace.userId, process.env.DATA_INTERNAL_SECRET, workspace.workspaceId)}`;
}
export function sameOrigin(request: Request) {
  const expected = new URL(process.env.APP_BASE_URL || request.url).origin;
  return request.headers.get("origin") === expected;
}

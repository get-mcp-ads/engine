import { sql as query } from "drizzle-orm";
import { db } from "./db";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
export const workspaceSql: WorkspaceSql = async <T>(
  strings: TemplateStringsArray,
  ...values: unknown[]
) => {
  const fragments = strings.flatMap((part, i) =>
    i < values.length
      ? [query.raw(part), query.param(values[i])]
      : [query.raw(part)],
  );
  const result = await db().execute(query.join(fragments, query.raw("")));
  return (Array.isArray(result) ? result : result.rows) as T[];
};

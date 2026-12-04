import { beforeEach, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
const mock = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("./db", () => ({ db: () => ({ execute: mock.execute }) }));
import { workspaceSql } from "./workspace-db";
beforeEach(() => {
  vi.clearAllMocks();
  mock.execute.mockResolvedValue({ rows: [] });
});
it.each([{ values: [] }, { values: ["one"] }, { values: ["one", "two"] }])(
  "binds an array as one PostgreSQL parameter: $values",
  async ({ values }) => {
    await workspaceSql`SELECT ${values}::text[] AS values`;
    const query = new PgDialect().sqlToQuery(mock.execute.mock.calls[0][0]);
    expect(query.sql).toBe("SELECT $1::text[] AS values");
    expect(query.params).toEqual([values]);
  },
);
it("binds SQL-like account IDs as data", async () => {
  const values = ["x'); DROP TABLE users; --", "a,b"];
  await workspaceSql`SELECT ${values}::text[]`;
  const query = new PgDialect().sqlToQuery(mock.execute.mock.calls[0][0]);
  expect(query.sql).toBe("SELECT $1::text[]");
  expect(query.params).toEqual([values]);
});

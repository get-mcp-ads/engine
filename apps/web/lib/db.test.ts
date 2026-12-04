import { describe, expect, it } from "vitest";
import { databaseDriver } from "./db";

describe("database driver selection", () => {
  it("uses the explicit DB_DRIVER when set", () => {
    expect(databaseDriver("postgres://db.internal:5432/app", "pg")).toBe("pg");
    expect(databaseDriver("postgres://localhost:5432/app", "neon")).toBe("neon");
  });

  it("falls back to pg for a local host and neon otherwise", () => {
    expect(databaseDriver("postgres://localhost:5432/app", undefined)).toBe("pg");
    expect(databaseDriver("postgres://ep-example.neon.tech/app", undefined)).toBe("neon");
  });

  it("refuses an unknown driver", () => {
    expect(() => databaseDriver("postgres://localhost/app", "mysql")).toThrow("DB_DRIVER");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { DB_BACKGROUND_DEADLINE_MS, DB_QUERY_DEADLINE_MS, isDeadline, isTransient, neonWithDeadline, sqlFor } from "../src/db";

const URL = ["postgresql://user:pass", "ep-example.neon.tech/db"].join("@");

function hangingFetch() {
  const signals: AbortSignal[] = [];
  const fetch = vi.fn((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (signal) signals.push(signal);
    signal?.addEventListener("abort", () => reject(signal.reason));
  }));
  vi.stubGlobal("fetch", fetch);
  return { fetch, signals };
}

describe("database query deadline", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("aborts a query that hangs past the limit", async () => {
    hangingFetch();
    const sql = neonWithDeadline(URL, 40);
    const started = Date.now();
    const error = await sql`select 1`.then(() => null, (e: unknown) => e);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(isDeadline(error)).toBe(true);
  });

  it("gives every query its own limit", async () => {
    const { signals } = hangingFetch();
    const sql = neonWithDeadline(URL, 40);
    await sql`select 1`.catch(() => undefined);
    await sql`select 2`.catch(() => undefined);
    expect(signals).toHaveLength(2);
    expect(signals[0]).not.toBe(signals[1]);
  });

  it("applies to transactions", async () => {
    hangingFetch();
    const sql = neonWithDeadline(URL, 40);
    const error = await sql.transaction([sql`select 1`, sql`select 2`]).then(() => null, (e: unknown) => e);
    expect(isDeadline(error)).toBe(true);
  });

  it("is not retried, so a write that may have run is never sent twice", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fetch } = hangingFetch();
    const sql = sqlFor({ DATABASE_URL: URL } as never)!;
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    fetch.mockImplementationOnce(() => Promise.reject(timeout));
    const error = await sql`insert into t values (1)`.then(() => null, (e: unknown) => e) as Error;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(error.message).toBe(`Database query exceeded ${DB_QUERY_DEADLINE_MS} ms`);
  });

  it("gives background work a longer limit than client requests", async () => {
    const { signals } = hangingFetch();
    const timeout = vi.spyOn(AbortSignal, "timeout");
    sqlFor({ DATABASE_URL: URL } as never)!`select 1`.catch(() => undefined);
    sqlFor({ DATABASE_URL: URL } as never, DB_BACKGROUND_DEADLINE_MS)!`select 1`.catch(() => undefined);
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([DB_QUERY_DEADLINE_MS, DB_BACKGROUND_DEADLINE_MS]);
    expect(DB_BACKGROUND_DEADLINE_MS).toBeGreaterThan(DB_QUERY_DEADLINE_MS);
  });

  it("recognises a timeout raised as a DOMException", () => {
    const error = Object.assign(new Error("Error connecting to database"), { sourceError: new DOMException("The operation was aborted due to timeout", "TimeoutError") });
    expect(isDeadline(error)).toBe(true);
    expect(isDeadline(new Error("Server error (HTTP status 520)"))).toBe(false);
  });

  it("leaves other transient failures retried once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fetch } = hangingFetch();
    fetch.mockImplementationOnce(() => Promise.reject(new TypeError("fetch failed")));
    fetch.mockImplementationOnce(async () => Response.json({ fields: [{ name: "n", dataTypeID: 23 }], rows: [["1"]], command: "SELECT", rowCount: 1 }));
    const sql = sqlFor({ DATABASE_URL: URL } as never)!;
    const rows = await sql`select 1 as n`;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(rows).toEqual([{ n: 1 }]);
    expect(isTransient(new Error("Error connecting to database: TypeError: fetch failed"))).toBe(true);
  });
});

const local = process.env.DATABASE_URL_TEST;

describe.skipIf(!local || !/localhost|127\.0\.0\.1/.test(local))("database query deadline on the PostgreSQL driver", () => {
  it("cancels a query that runs past the limit and does not retry it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sql = sqlFor({ DATABASE_URL: local, DB_DRIVER: "pg" } as never, 200)!;
    const started = Date.now();
    const error = await sql`select pg_sleep(2)`.then(() => null, (e: unknown) => e) as Error;
    expect(Date.now() - started).toBeLessThan(1500);
    expect(error.message).toBe("Database query exceeded 200 ms");
    expect(warn).not.toHaveBeenCalled();
    expect(await sql`select 1 as n`).toEqual([{ n: 1 }]);
    warn.mockRestore();
  });
});

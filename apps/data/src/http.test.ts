import { describe, expect, it } from "vitest";
import { readJson, handleDataRequest } from "./http";
import type { Env } from "./types";
import type { Sql } from "@get-mcp-ads/data";
describe("Data HTTP boundary", () => {
  const env = {
    DATA_PUBLIC_URL: "https://api.example.com",
    DATA_INTERNAL_SECRET: "test",
  } as Env;
  const sql = (async () => {
    throw new Error("Unexpected database access");
  }) as Sql;
  it("exposes health and OpenAPI without an account or a credential", async () => {
    expect(
      (
        await handleDataRequest(
          new Request("https://api.example.com/health"),
          env,
          sql,
        )
      ).status,
    ).toBe(200);
    const doc = (await (
      await handleDataRequest(
        new Request("https://api.example.com/v1/openapi.json"),
        env,
        sql,
      )
    ).json()) as any;
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.paths["/v1/exports"]).toBeDefined();
  });
  it("rejects unauthenticated calls and never permits cross-origin credential access", async () => {
    const result = await handleDataRequest(
      new Request("https://api.example.com/v1/accounts", {
        headers: { Origin: "https://foreign.example" },
      }),
      env,
      sql,
    );
    expect(result.status).toBe(401);
    expect(result.headers.get("access-control-allow-origin")).toBeNull();
    expect(result.headers.get("www-authenticate")).toContain("Bearer");
  });
  it("bounds streamed payloads even without content-length", async () => {
    const request = new Request("https://api.example.com/v1/exports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: "a".repeat(140000) }),
    });
    await expect(readJson(request)).rejects.toMatchObject({ status: 413 });
  });
  it("rejects malformed JSON and unsupported media types", async () => {
    await expect(
      readJson(
        new Request("https://api.example.com", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{",
        }),
      ),
    ).rejects.toMatchObject({ code: "INVALID_JSON" });
    await expect(
      readJson(
        new Request("https://api.example.com", {
          method: "POST",
          body: "{}",
        }),
      ),
    ).rejects.toMatchObject({ status: 415 });
  });
});

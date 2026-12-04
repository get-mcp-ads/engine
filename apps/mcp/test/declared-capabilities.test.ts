import { expect, it } from "vitest";
import { declaredCapabilities } from "../src/client";

it("logs capability and extension names and UI MIME types, never values", () => {
  expect(declaredCapabilities(undefined)).toBeNull();
  expect(declaredCapabilities({
    roots: { listChanged: true },
    extensions: {
      "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] },
      "vendor/x": { token: "secret", other: 1 },
    },
  })).toEqual({
    keys: ["roots", "extensions"],
    extensions: { "io.modelcontextprotocol/ui": ["text/html;profile=mcp-app"], "vendor/x": ["token", "other"] },
  });
});

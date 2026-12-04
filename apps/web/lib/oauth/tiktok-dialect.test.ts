import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROVIDERS } from "./providers";

const FLOW = readFileSync(join(__dirname, "flow.ts"), "utf8");
const CALLBACK = readFileSync(
  join(__dirname, "..", "..", "app", "oauth", "[platform]", "callback", "route.ts"),
  "utf8",
);

describe("TikTok dialect", () => {
  const tiktok = PROVIDERS.tiktok_ads;

  it("names the app app_id at authorization, not client_id", () => {
    expect(tiktok.dialect?.clientIdParam).toBe("app_id");
  });

  it("does not send response_type, which TikTok rejects", () => {
    expect(tiktok.dialect?.sendResponseType).toBe(false);
  });

  it("reads the code from auth_code on return", () => {
    expect(tiktok.dialect?.codeParam).toBe("auth_code");
  });

  it("exchanges in JSON, with secret and auth_code", () => {
    expect(tiktok.dialect?.tokenBody).toBe("json");
    expect(tiktok.dialect?.tokenFields?.clientId).toBe("app_id");
    expect(tiktok.dialect?.tokenFields?.clientSecret).toBe("secret");
    expect(tiktok.dialect?.tokenFields?.code).toBe("auth_code");
    expect(tiktok.dialect?.tokenFields?.grantType).toBe("auth_code");
  });

  it("does not send redirect_uri on exchange", () => {
    expect(tiktok.dialect?.tokenFields?.redirectUri).toBeNull();
  });
});

describe("the flow reads the dialect instead of hardcoding it", () => {
  it("builds the id parameter from configuration", () => {
    expect(FLOW).toMatch(/\[dialect\.clientIdParam \?\? "client_id"\]/);
  });

  it("makes response_type conditional", () => {
    expect(FLOW).toMatch(/sendResponseType === false/);
  });

  it("chooses JSON or form encoding per provider", () => {
    expect(FLOW).toMatch(/tokenBody === "json"/);
    expect(FLOW).toMatch(/asJson \? JSON\.stringify\(fields\) : new URLSearchParams\(fields\)/);
  });

  it("tells a rejected redirect_uri apart from a renamed one", () => {
    expect(FLOW).toMatch(/names\.redirectUri !== null/);
  });

  it("the callback reads the parameter the provider declares", () => {
    expect(CALLBACK).toMatch(/dialect\?\.codeParam \?\? "code"/);
  });
});

describe("other providers stay standard", () => {
  it("no dialect outside TikTok, Pinterest and Reddit", () => {
    for (const [id, config] of Object.entries(PROVIDERS)) {
      if (id === "tiktok_ads" || id === "pinterest_ads" || id === "reddit_ads") continue;
      expect(config.dialect, id).toBeUndefined();
    }
  });
});

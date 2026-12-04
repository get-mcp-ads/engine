import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collect, writeToolNames } from "../src/registry";
import { DATA_MANAGER_RECONNECT, googleUserIdentifiers } from "../src/google-ads-writes";
import { auditSnapshot } from "@get-mcp-ads/db/audit";

type Call = { url: URL; method: string; headers: Record<string, string>; body: any };
let calls: Call[] = [];
const parsed = (r: any) => ({ ...JSON.parse(r.content[0].text), isError: r.isError });
const tool = (name: string, config: object) => collect("google_ads", config).find((t) => t.name === name)!.handler;
function stub(answer: (c: Call) => unknown) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    let body: any = init.body;
    try { body = typeof body === "string" ? JSON.parse(body) : body; } catch { body = new URLSearchParams(body); }
    const call = { url, method: init.method || "GET", headers: Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])), body };
    calls.push(call);
    const value = answer(call);
    return value instanceof Response ? value : Response.json(value);
  }));
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const EMAIL = " Jane.Doe+promo@Gmail.com ", PHONE = "+33 6 12 34 56 78";
const DIGESTS = [sha("janedoe@gmail.com"), sha("+33612345678"), sha("solo@example.com")];
const CLEAR = ["Jane", "jane", "Doe", "612345678", "solo@example.com"];
const ADWORDS = "https://www.googleapis.com/auth/adwords", DATA_MANAGER = "https://www.googleapis.com/auth/datamanager";
const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
const args = { customerId: "9900000001", currency: "EUR", userListId: "9497851407", members: [{ email: EMAIL, phone: PHONE }, { email: "solo@example.com" }], consent: { adUserData: "GRANTED", adPersonalization: "GRANTED" } };
const upload = (extra: object = {}, cfg: object = config) => tool("google_ads_upload_customer_match", cfg)({ ...args, ...extra }).then(parsed);
const ownedList = { type: "CRM_BASED", readOnly: false, accessReason: "OWNED", crmBasedUserList: { uploadKeyType: "CONTACT_INFO" } };

const google = (o: { scope?: string | null; list?: object; dm?: (c: Call) => unknown } = {}) => (c: Call) => {
  if (c.url.hostname === "oauth2.googleapis.com") return { access_token: "access", ...(o.scope === null ? {} : { scope: o.scope ?? `${ADWORDS} ${DATA_MANAGER}` }) };
  if (c.url.hostname === "datamanager.googleapis.com") return o.dm ? o.dm(c) : { requestId: "dm-request-1" };
  if (String(c.body?.query).includes("FROM user_list")) return { results: [{ userList: o.list ?? ownedList }] };
  return { results: [{ customer: { id: "9900000001", currencyCode: "EUR", testAccount: false } }] };
};
const dataManagerCalls = () => calls.filter((c) => c.url.hostname === "datamanager.googleapis.com");
const noIdentifier = (value: unknown) => {
  const text = JSON.stringify(value);
  for (const secret of [...CLEAR, ...DIGESTS]) expect(text).not.toContain(secret);
};

describe("Customer Match identifiers", () => {
  it("follow the Data Manager formatting rules, hex SHA-256", async () => {
    expect(await googleUserIdentifiers({ email: EMAIL, phone: PHONE })).toEqual([{ emailAddress: sha("janedoe@gmail.com") }, { phoneNumber: sha("+33612345678") }]);
    expect(await googleUserIdentifiers({ email: "cloudy.sanfrancisco+shopping@gmail.com" })).toEqual([{ emailAddress: sha("cloudysanfrancisco@gmail.com") }]);
    expect(await googleUserIdentifiers({ email: "user.name+NYC@Example.com" })).toEqual([{ emailAddress: sha("user.name+nyc@example.com") }]);
    expect(await googleUserIdentifiers({ email: "jane doe@example.com" })).toEqual([{ emailAddress: sha("janedoe@example.com") }]);
    expect(await googleUserIdentifiers({ phone: "+1 (800) 555-0100" })).toEqual([{ phoneNumber: sha("+18005550100") }]);
    await expect(googleUserIdentifiers({ phone: "(800)555-0100" })).rejects.toThrow("international format");
  });
});

describe("google_ads_upload_customer_match", () => {
  it("stays a write discovered on demand, next to a read of its status", () => {
    expect(writeToolNames("google_ads")).toContain("google_ads_upload_customer_match");
    expect(writeToolNames("google_ads")).not.toContain("google_ads_get_customer_match_status");
    expect(collect("google_ads", config).map((t) => t.name)).toContain("google_ads_get_customer_match_status");
  });

  it("previews counts, destination and consent without a call or an identifier", async () => {
    stub(google());
    const preview = await upload();
    expect(calls).toHaveLength(0);
    expect(preview).toMatchObject({
      applied: false, members: 2, emails: 2, phones: 1, userList: "customers/9900000001/userLists/9497851407",
      destination: { operatingAccount: { accountType: "GOOGLE_ADS", accountId: "9900000001" }, productDestinationId: "9497851407" },
      consent: { adUserData: "GRANTED", adPersonalization: "GRANTED" },
    });
    expect(preview.customerMatchTerms).toContain("acceptCustomerMatchTerms:true");
    expect(preview.planHash).toMatch(/^[a-f0-9]{64}$/);
    noIdentifier(preview);
  });

  it("does not state the Customer Match terms for the person", async () => {
    stub(google());
    const preview = await upload();
    await expect(upload({ confirm: true, expectedPlanHash: preview.planHash })).rejects.toThrow("acceptCustomerMatchTerms");
    await expect(upload({ validateOnly: true })).rejects.toThrow("acceptCustomerMatchTerms");
    expect(calls).toHaveLength(0);
  });

  it("sends one ingest request with hashed members, explicit consent and the terms, then returns its requestId", async () => {
    stub(google());
    const preview = await upload({ acceptCustomerMatchTerms: true });
    const r = await upload({ acceptCustomerMatchTerms: true, confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: true, requestId: "dm-request-1", members: 2, operation: "add" });
    expect(r.nextAction).toContain("google_ads_get_customer_match_status");
    const [ingest] = dataManagerCalls();
    expect(dataManagerCalls()).toHaveLength(1);
    expect(ingest.method).toBe("POST");
    expect(ingest.url.href).toBe("https://datamanager.googleapis.com/v1/audienceMembers:ingest");
    expect(ingest.headers.authorization).toBe("Bearer access");
    expect(ingest.headers["developer-token"]).toBeUndefined();
    expect(ingest.headers["login-account"]).toBeUndefined();
    expect(ingest.body).toEqual({
      destinations: [{ operatingAccount: { accountType: "GOOGLE_ADS", accountId: "9900000001" }, productDestinationId: "9497851407" }],
      audienceMembers: [
        { compositeData: { userData: { userIdentifiers: [{ emailAddress: DIGESTS[0] }, { phoneNumber: DIGESTS[1] }] } } },
        { compositeData: { userData: { userIdentifiers: [{ emailAddress: DIGESTS[2] }] } } },
      ],
      encoding: "HEX",
      consent: { adUserData: "CONSENT_GRANTED", adPersonalization: "CONSENT_GRANTED" },
      termsOfService: { customerMatchTermsOfServiceStatus: "ACCEPTED" },
      validateOnly: false,
    });
    for (const secret of CLEAR) expect(JSON.stringify(calls.map((c) => c.body))).not.toContain(secret);
    noIdentifier(r);
    expect(calls.some((c) => c.url.pathname.includes("offlineUserDataJobs"))).toBe(false);
  });

  it("states denied consent as denied", async () => {
    stub(google());
    const denied = { consent: { adUserData: "DENIED", adPersonalization: "GRANTED" }, acceptCustomerMatchTerms: true };
    const preview = await upload(denied);
    await upload({ ...denied, confirm: true, expectedPlanHash: preview.planHash });
    expect(dataManagerCalls()[0].body.consent).toEqual({ adUserData: "CONSENT_DENIED", adPersonalization: "CONSENT_GRANTED" });
  });

  it("names the manager as login account when an MCC is in play", async () => {
    stub(google());
    const cfg = { ...config, loginCustomerId: "1112223334" };
    const preview = await upload({ acceptCustomerMatchTerms: true }, cfg);
    expect(preview.destination.loginAccount).toEqual({ accountType: "GOOGLE_ADS", accountId: "1112223334" });
    await upload({ acceptCustomerMatchTerms: true, confirm: true, expectedPlanHash: preview.planHash }, cfg);
    expect(dataManagerCalls()[0].body.destinations[0]).toEqual({ operatingAccount: { accountType: "GOOGLE_ADS", accountId: "9900000001" }, loginAccount: { accountType: "GOOGLE_ADS", accountId: "1112223334" }, productDestinationId: "9497851407" });
  });

  it("removes members without consent nor terms, which the removal does not take", async () => {
    stub(google());
    const preview = await upload({ operation: "remove" });
    expect(preview.customerMatchTerms).toBe("not needed to remove");
    const r = await upload({ operation: "remove", confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: true, operation: "remove" });
    const [remove] = dataManagerCalls();
    expect(remove.url.pathname).toBe("/v1/audienceMembers:remove");
    expect(remove.body.consent).toBeUndefined();
    expect(remove.body.termsOfService).toBeUndefined();
    expect(remove.body.encoding).toBe("HEX");
  });

  it("asks Google to validate without uploading", async () => {
    stub(google({ dm: () => ({}) }));
    const r = await upload({ acceptCustomerMatchTerms: true, validateOnly: true });
    expect(r).toMatchObject({ applied: false, validatedByGoogle: true });
    expect(dataManagerCalls()[0].body.validateOnly).toBe(true);
  });

  it("gives the exact reconnection when the connection lacks the Data Manager permission, before anything leaves", async () => {
    stub(google({ scope: ADWORDS }));
    const preview = await upload({ acceptCustomerMatchTerms: true });
    const r = await upload({ acceptCustomerMatchTerms: true, confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: false, outcome: "rejected", isError: true });
    expect(r.nextAction).toContain(DATA_MANAGER_RECONNECT);
    expect(DATA_MANAGER_RECONNECT).toBe("/oauth/google_ads/start?dataManager=1");
    expect(r.nextAction).toContain("Nothing was uploaded");
    expect(dataManagerCalls()).toHaveLength(0);
  });

  it("gives the same reconnection when Google answers that the scope is insufficient", async () => {
    stub(google({ scope: null, dm: () => Response.json({ error: { code: 403, status: "PERMISSION_DENIED", message: "Request had insufficient authentication scopes.", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } }, { status: 403 }) }));
    const preview = await upload({ acceptCustomerMatchTerms: true });
    const r = await upload({ acceptCustomerMatchTerms: true, confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: false, outcome: "rejected", httpStatus: 403, reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" });
    expect(r.nextAction).toContain(DATA_MANAGER_RECONNECT);
  });

  it("returns Google's refusal without the digests Google may quote", async () => {
    const quoted = DIGESTS[0];
    stub(google({ dm: () => Response.json({ error: { code: 400, status: "INVALID_ARGUMENT", message: `Bad value ${quoted}`, details: [{ "@type": "type.googleapis.com/google.rpc.BadRequest", fieldViolations: [{ field: "audience_members[0].composite_data.user_data.user_identifiers[0]", reason: "INVALID_HEX_ENCODING", description: `Malformed ${quoted}` }] }] } }, { status: 400 }) }));
    const preview = await upload({ acceptCustomerMatchTerms: true });
    const r = await upload({ acceptCustomerMatchTerms: true, confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: false, outcome: "rejected", httpStatus: 400, violations: [{ reason: "INVALID_HEX_ENCODING" }] });
    noIdentifier(r);
  });

  it("refuses a list that is not an owned CONTACT_INFO list, before any upload", async () => {
    stub(google({ list: { type: "RULE_BASED", accessReason: "OWNED" } }));
    const preview = await upload({ acceptCustomerMatchTerms: true });
    const r = await upload({ acceptCustomerMatchTerms: true, confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: false, outcome: "rejected" });
    expect(dataManagerCalls()).toHaveLength(0);
  });

  it("keeps an uncertain upload uncertain: a lost reply is thrown, never reported as refused", async () => {
    stub(google({ dm: () => Response.json({ error: { code: 503, status: "UNAVAILABLE" } }, { status: 503 }) }));
    const preview = await upload({ acceptCustomerMatchTerms: true });
    await expect(upload({ acceptCustomerMatchTerms: true, confirm: true, expectedPlanHash: preview.planHash })).rejects.toThrow("UNAVAILABLE");
  });

  it("logs and audits no identifier, clear or hashed", async () => {
    const logged: unknown[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { logged.push(a); });
    stub(google());
    const requested = { ...args, acceptCustomerMatchTerms: true };
    const preview = await upload({ acceptCustomerMatchTerms: true });
    const r = await upload({ acceptCustomerMatchTerms: true, confirm: true, expectedPlanHash: preview.planHash });
    stub(google({ dm: () => Response.json({ error: { code: 400, status: "INVALID_ARGUMENT", message: `Bad ${DIGESTS[1]}` } }, { status: 400 }) }));
    const refused = await upload({ acceptCustomerMatchTerms: true, confirm: true, expectedPlanHash: preview.planHash });
    noIdentifier(auditSnapshot({ before: { preview, requested }, after: { response: r } }));
    noIdentifier(auditSnapshot({ after: { response: refused } }));
    noIdentifier(logged);
  });
});

describe("google_ads_get_customer_match_status", () => {
  const status = (extra: object = {}, cfg: object = config) => tool("google_ads_get_customer_match_status", cfg)({ customerId: "9900000001", currency: "EUR", userListId: "9497851407", ...extra }).then(parsed);
  const list = { name: "accountTypes/GOOGLE_ADS/accounts/9900000001/userLists/9497851407", id: "9497851407", displayName: "CRM buyers", membershipStatus: "OPEN",
    sizeInfo: { searchNetworkMembersCount: "1200", displayNetworkMembersCount: "1500", youtubeMembersCount: "900", gmailMembersCount: "800" },
    ingestedUserListInfo: { uploadKeyTypes: ["CONTACT_ID"], contactIdInfo: { matchRatePercentage: 42 } } };
  const requestStatus = { requestStatusPerDestination: [{
    destination: { operatingAccount: { accountType: "GOOGLE_ADS", accountId: "9900000001" }, productDestinationId: "9497851407" },
    requestStatus: "PARTIAL_SUCCESS",
    errorInfo: { errorCounts: [{ recordCount: "1", reason: "PROCESSING_ERROR_REASON_DENIED_CONSENT" }] },
    audienceMembersIngestionStatus: { compositeDataIngestionStatus: { recordCount: "2", dataTypeCounts: [{ type: "EMAIL", count: "2" }, { type: "PHONE_NUMBER", count: "1" }], uploadMatchRateRange: "MATCH_RATE_RANGE_41_TO_50" } },
  }] };
  const dm = (c: Call) => c.url.pathname.startsWith("/v1/requestStatus:retrieve") ? requestStatus : list;

  it("reads the list size and match rate, and the request status Google exposes", async () => {
    stub(google({ dm }));
    const r = await status({ requestId: "dm-request-1" });
    expect(r).toMatchObject({
      list: { name: "CRM buyers", membershipStatus: "OPEN", members: { search: 1200, display: 1500, youtube: 900, gmail: 800 }, matchRatePercentage: 42 },
      request: { requestId: "dm-request-1", operation: "add", status: "PARTIAL_SUCCESS", records: 2, identifiers: { EMAIL: 2, PHONE_NUMBER: 1 }, uploadMatchRateRange: "MATCH_RATE_RANGE_41_TO_50", errors: [{ reason: "PROCESSING_ERROR_REASON_DENIED_CONSENT", records: 1 }] },
    });
    const [read, retrieve] = dataManagerCalls();
    expect(read.method).toBe("GET");
    expect(read.url.href).toBe("https://datamanager.googleapis.com/v1/accountTypes/GOOGLE_ADS/accounts/9900000001/userLists/9497851407");
    expect(retrieve.url.searchParams.get("requestId")).toBe("dm-request-1");
    expect(calls.every((c) => c.method === "GET" || c.url.hostname !== "datamanager.googleapis.com")).toBe(true);
  });

  it("reads through the manager with the login-account header", async () => {
    stub(google({ dm }));
    await status({}, { ...config, loginCustomerId: "111-222-3334" });
    expect(dataManagerCalls()[0].headers["login-account"]).toBe("accountTypes/GOOGLE_ADS/accounts/1112223334");
  });

  it("does not report a request that sent nothing to this list", async () => {
    stub(google({ dm: (c) => c.url.pathname.startsWith("/v1/requestStatus:retrieve") ? { requestStatusPerDestination: [{ ...requestStatus.requestStatusPerDestination[0], destination: { operatingAccount: { accountType: "GOOGLE_ADS", accountId: "9999999999" }, productDestinationId: "1" } }] } : list }));
    expect((await status({ requestId: "dm-request-1" })).request).toMatchObject({ status: "NOT_FOR_THIS_LIST" });
  });

  it("gives the reconnection when the connection lacks the Data Manager permission", async () => {
    stub(google({ scope: ADWORDS }));
    await expect(status()).rejects.toThrow(DATA_MANAGER_RECONNECT);
    expect(dataManagerCalls()).toHaveLength(0);
  });
});

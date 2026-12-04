import { BING_OPERATIONS, type BingOperation } from "./operations";
import { refreshBingToken, type BingOAuthCredentials, type BingTokens } from "./oauth";

export type BingEnvironment = "sandbox" | "production";
export type BingIdentity = "Microsoft" | "Google";
export type BingRow = Record<string, unknown>;
export type BingConfig = {
  environment: BingEnvironment;
  identityProvider: BingIdentity;
  accessToken: string;
  developerToken?: string;
  allowProductionWrites?: boolean;
  beforeRequest?: () => Promise<void>;
  refreshToken?: string;
  expiresAt?: string;
  oauthCredentials?: BingOAuthCredentials;
  onTokenRefresh?: (tokens: BingTokens) => Promise<void>;
};
export const SANDBOX_DEVELOPER_TOKEN = "BBD37VB98";
export function bingId(value: unknown): string {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= BigInt("9223372036854775807")) return value;
  throw new Error("Invalid Microsoft Advertising ID. Use the numeric ID, not the account number.");
}
function record(value: unknown): BingRow {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Microsoft Advertising returned an invalid response.");
  return value as BingRow;
}
export type BingErrorDetail = { code: number; errorCode?: string; fieldPath?: string };
export function bingErrorDetails(errors: unknown[]): BingErrorDetail[] {
  return errors.flatMap(error => {
    const e = error && typeof error === "object" ? error as BingRow : {};
    const nested = Array.isArray(e.BatchErrors) ? bingErrorDetails(e.BatchErrors) : [];
    if (typeof e.Code !== "number" || !Number.isSafeInteger(e.Code)) return nested;
    return [{ code: e.Code,
      ...(typeof e.ErrorCode === "string" && /^[A-Za-z][A-Za-z0-9]{0,99}$/.test(e.ErrorCode) ? { errorCode: e.ErrorCode } : {}),
      ...(typeof e.FieldPath === "string" && /^[A-Za-z0-9_.[\]]{1,200}$/.test(e.FieldPath) ? { fieldPath: e.FieldPath } : {}) }, ...nested];
  }).slice(0, 20);
}
export const bingErrorLabel = (d: BingErrorDetail) => [d.code, d.errorCode, d.fieldPath && `at ${d.fieldPath}`].filter(Boolean).join(" ");
export class BingApiError extends Error {
  constructor(readonly status: number, readonly codes: string[], readonly trackingId: string | null, readonly details: BingErrorDetail[] = []) {
    super(`Microsoft Advertising API ${status}${details.length ? ` (${details.map(bingErrorLabel).join(", ")})` : codes.length ? ` (${codes.join(", ")})` : ""}. Reconcile uncertain writes before retrying.`);
  }
  get refused() { return this.status >= 400 && this.status < 500; }
}

export class BingClient {
  private readonly config: Readonly<BingConfig>;
  private token: Promise<string> | undefined;
  constructor(config: BingConfig) {
    if (!["sandbox", "production"].includes(config.environment)) throw new Error("Explicit Microsoft Advertising environment required.");
    if (!["Microsoft", "Google"].includes(config.identityProvider)) throw new Error("Explicit Microsoft Advertising identity provider required.");
    if (!config.accessToken) throw new Error("Microsoft Advertising authorization required.");
    if (config.environment === "production" && (!config.developerToken || config.developerToken === SANDBOX_DEVELOPER_TOKEN)) throw new Error("Production requires your own Microsoft Advertising developer token.");
    this.config = Object.freeze({ ...config });
  }
  private async accessToken() {
    if (!this.token) this.token = (async () => {
      if (this.config.expiresAt && Date.parse(this.config.expiresAt) < Date.now() + 60000) {
        if (!this.config.refreshToken || !this.config.oauthCredentials || !this.config.onTokenRefresh) throw new Error("Microsoft Advertising token expired; reconnect.");
        const tokens = await refreshBingToken(this.config.oauthCredentials, this.config.refreshToken);
        await this.config.onTokenRefresh(tokens);
        return tokens.accessToken;
      }
      return this.config.accessToken;
    })();
    return this.token;
  }
  async request(operation: BingOperation, body: BingRow, scope?: { accountId: string; customerId: string }): Promise<BingRow> {
    if (!Object.hasOwn(BING_OPERATIONS, operation)) throw new Error("Unsupported Microsoft Advertising operation.");
    const spec = BING_OPERATIONS[operation];
    if (spec.write && this.config.environment !== "sandbox" && this.config.allowProductionWrites !== true) throw new Error("Microsoft Advertising production writes are not enabled.");
    const url = this.config.environment === "sandbox" ? spec.sandboxUrl : spec.productionUrl;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${await this.accessToken()}`,
      DeveloperToken: this.config.environment === "sandbox" ? SANDBOX_DEVELOPER_TOKEN : this.config.developerToken!,
      "Content-Type": "application/json", Accept: "application/json",
      ...(this.config.identityProvider === "Google" ? { IdentityProvider: "Google" } : {}),
    };
    if (url.includes("/CampaignManagement/") || (url.includes("/Reporting/") && scope)) {
      if (!scope) throw new Error("Microsoft Advertising account and customer scope required.");
      headers.CustomerAccountId = bingId(scope.accountId);
      headers.CustomerId = bingId(scope.customerId);
      if (body.AccountId != null && bingId(body.AccountId) !== headers.CustomerAccountId) throw new Error("Microsoft Advertising account scope mismatch.");
    }
    const campaignFields = "CpvCpmBiddingScheme, LifetimeBudgetFields, MaxConversionValueBiddingScheme, TargetImpressionShareBiddingScheme, TargetCpaInMaxConversion, AutoGeneratedTextAndImageOptOutInPerformanceMaxSettings";
    const additionalFields: Partial<Record<BingOperation, string>> = {
      getcampaignsbyaccountid: campaignFields, getcampaignsbyids: campaignFields,
      getadgroupsbycampaignid: "AdGroupType, CpvBid, CpmBid, UsePredictiveTargeting", getadgroupsbyids: "AdGroupType, CpvBid, CpmBid, UsePredictiveTargeting",
      getadsbyadgroupid: "Videos, AdSubType, LongHeadlines",
      getassetgroupsbycampaignid: "AssetGroupSearchThemes, TrackingUrlTemplate, FinalUrlSuffix, UrlCustomParameters",
    };
    const requestBody = additionalFields[operation] ? { ReturnAdditionalFields: additionalFields[operation], ...body } : body;
    await this.config.beforeRequest?.();
    const response = await fetch(url, {
      method: spec.method, headers, body: JSON.stringify(requestBody), redirect: "manual", signal: AbortSignal.timeout(30_000),
    });
    let result: BingRow;
    try { result = record(await response.json()); }
    catch { throw new BingApiError(response.status, ["invalid_response"], null); }
    const errors = [result.Errors, result.OperationErrors, result.BatchErrors].flatMap(v => Array.isArray(v) ? v : []);
    if (!response.ok || errors.length) {
      const codes = errors.flatMap(error => {
        const code = error && typeof error === "object" ? (error as BingRow).Code : undefined;
        return typeof code === "number" && Number.isSafeInteger(code) ? [String(code)] : [];
      }).slice(0, 20);
      const tracking = response.headers.get("TrackingId");
      throw new BingApiError(response.status, codes, tracking && /^[a-zA-Z0-9-]{1,80}$/.test(tracking) ? tracking : null, bingErrorDetails(errors));
    }
    return result;
  }

  async accounts(): Promise<{ id: string; customerId: string; name: string; currency?: string }[]> {
    const user = record((await this.request("getuser", { UserId: null })).User);
    const userId = bingId(user.Id);
    const found = new Map<string, { id: string; customerId: string; name: string; currency?: string }>();
    const pageFingerprints = new Set<string>();
    for (let index = 0; index < 100; index++) {
      const result = await this.request("searchaccounts", {
        Predicates: [{ Field: "UserId", Operator: "Equals", Value: userId }], PageInfo: { Index: index, Size: 100 },
      });
      if (!Array.isArray(result.Accounts)) throw new Error("Microsoft Advertising account discovery returned an invalid list.");
      const rows = result.Accounts.map(record);
      const fingerprint = rows.map(row => bingId(row.Id)).join(",");
      if (rows.length && pageFingerprints.has(fingerprint)) throw new Error("Microsoft Advertising account pagination repeated; discovery incomplete.");
      pageFingerprints.add(fingerprint);
      for (const row of rows) {
        const id = bingId(row.Id);
        found.set(id, { id, customerId: bingId(row.ParentCustomerId), name: typeof row.Name === "string" ? row.Name : id, ...(typeof row.CurrencyCode === "string" ? { currency: row.CurrencyCode } : {}) });
      }
      if (rows.length < 100) return [...found.values()];
    }
    throw new Error("Microsoft Advertising account discovery exceeded its pagination limit.");
  }
}

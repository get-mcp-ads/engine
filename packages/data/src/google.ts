import { decryptToken, encryptToken } from "@get-mcp-ads/db/crypto";
import { DataError, type Principal, type Sql } from "./contracts";
import { base64url } from "./crypto";

export const GOOGLE_SCOPES = {
  sheets: ["https://www.googleapis.com/auth/drive.file"],
  cloud: [
    "https://www.googleapis.com/auth/bigquery",
    "https://www.googleapis.com/auth/devstorage.read_write",
  ],
} as const;

export async function googleAccountLabel(token: string): Promise<string | null> {
  const about = await googleRequest(
    token,
    "drive",
    "/drive/v3/about?fields=user(displayName,emailAddress)",
  );
  const name = typeof about?.user?.displayName === "string"
    ? about.user.displayName.trim() : "";
  const email = typeof about?.user?.emailAddress === "string"
    ? about.user.emailAddress.trim() : "";
  return name && email && name !== email
    ? `${name} (${email})`
    : email || name || null;
}

export type GoogleEnv = {
  TOKEN_ENCRYPTION_KEY?: string;
  DATA_GOOGLE_CLIENT_ID?: string;
  DATA_GOOGLE_CLIENT_SECRET?: string;
};
type Credentials = {
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
  client_email?: string;
  private_key?: string;
};
type GoogleConnection = {
  id: string;
  encrypted_credentials: string;
  auth_type: string;
  scopes: string[];
};
export async function googleAccessToken(
  sql: Sql,
  env: GoogleEnv,
  p: Pick<Principal, "orgId" | "workspaceId">,
  connectionId: string,
): Promise<string> {
  if (!env.TOKEN_ENCRYPTION_KEY)
    throw new DataError(
      "GOOGLE_NOT_CONFIGURED",
      "Google destination encryption is not configured.",
      503,
    );
  const [connection] =
    await sql<GoogleConnection>`SELECT id,encrypted_credentials,auth_type,scopes FROM data_google_connections WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND id=${connectionId} AND revoked_at IS NULL`;
  if (!connection)
    throw new DataError(
      "GOOGLE_RECONNECT_REQUIRED",
      "Reconnect this Google destination.",
      403,
    );
  const credentials = JSON.parse(
    decryptToken(connection.encrypted_credentials, env.TOKEN_ENCRYPTION_KEY),
  ) as Credentials;
  if (
    credentials.access_token &&
    (credentials.expires_at ?? 0) > Date.now() + 60000
  )
    return credentials.access_token;
  const lease = crypto.randomUUID();
  const claimed =
    await sql`UPDATE data_google_connections SET refresh_lease_id=${lease},refresh_lease_until=now()+interval '60 seconds'
    WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND id=${connectionId} AND revoked_at IS NULL AND (refresh_lease_until IS NULL OR refresh_lease_until<now()) RETURNING id`;
  if (!claimed.length)
    throw new DataError(
      "GOOGLE_REFRESH_PENDING",
      "Google authorization is being refreshed. Retry shortly.",
      503,
      5,
    );
  try {
    let body: URLSearchParams;
    if (connection.auth_type === "service_account") {
      if (!credentials.client_email || !credentials.private_key)
        throw new DataError(
          "GOOGLE_RECONNECT_REQUIRED",
          "The Google service account configuration is incomplete.",
          403,
        );
      const now = Math.floor(Date.now() / 1000),
        enc = new TextEncoder();
      const header = base64url(
        enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })),
      );
      const claims = base64url(
        enc.encode(
          JSON.stringify({
            iss: credentials.client_email,
            scope: connection.scopes.join(" "),
            aud: "https://oauth2.googleapis.com/token",
            iat: now,
            exp: now + 3600,
          }),
        ),
      );
      const pem = credentials.private_key
        .replace(/-----[^-]+-----/g, "")
        .replace(/\s/g, "");
      const key = await crypto.subtle.importKey(
        "pkcs8",
        Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const signature = base64url(
        new Uint8Array(
          await crypto.subtle.sign(
            "RSASSA-PKCS1-v1_5",
            key,
            enc.encode(`${header}.${claims}`),
          ),
        ),
      );
      body = new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${header}.${claims}.${signature}`,
      });
    } else {
      if (
        !env.DATA_GOOGLE_CLIENT_ID ||
        !env.DATA_GOOGLE_CLIENT_SECRET ||
        !credentials.refresh_token
      )
        throw new DataError(
          "GOOGLE_RECONNECT_REQUIRED",
          "Reconnect Google to enable scheduled updates.",
          403,
        );
      body = new URLSearchParams({
        grant_type: "refresh_token",
        client_id: env.DATA_GOOGLE_CLIENT_ID,
        client_secret: env.DATA_GOOGLE_CLIENT_SECRET,
        refresh_token: credentials.refresh_token,
      });
    }
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok)
      throw new DataError(
        response.status >= 500 || response.status === 429
          ? "GOOGLE_UNAVAILABLE"
          : "GOOGLE_RECONNECT_REQUIRED",
        "Google authorization could not be renewed. Reconnect if the issue persists.",
        response.status >= 500 || response.status === 429 ? 503 : 403,
      );
    const token = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
    };
    if (!token.access_token)
      throw new DataError(
        "GOOGLE_RECONNECT_REQUIRED",
        "Google did not return an access token.",
        403,
      );
    const updated = encryptToken(
      JSON.stringify({
        ...credentials,
        access_token: token.access_token,
        refresh_token: token.refresh_token ?? credentials.refresh_token,
        expires_at: Date.now() + Number(token.expires_in ?? 3600) * 1000,
      }),
      env.TOKEN_ENCRYPTION_KEY,
    );
    const saved =
      await sql`UPDATE data_google_connections SET encrypted_credentials=${updated},updated_at=now(),refresh_lease_id=NULL,refresh_lease_until=NULL
      WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND id=${connectionId} AND revoked_at IS NULL AND refresh_lease_id=${lease} AND encrypted_credentials=${connection.encrypted_credentials} RETURNING id`;
    if (!saved.length)
      throw new DataError(
        "GOOGLE_CONNECTION_CHANGED",
        "Google access changed during refresh. Retry with the current connection.",
        409,
      );
    return token.access_token;
  } finally {
    await sql`UPDATE data_google_connections SET refresh_lease_id=NULL,refresh_lease_until=NULL WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND id=${connectionId} AND refresh_lease_id=${lease}`;
  }
}
const HOSTS = {
  sheets: "https://sheets.googleapis.com",
  bigquery: "https://bigquery.googleapis.com",
  storage: "https://storage.googleapis.com",
  drive: "https://www.googleapis.com",
};
export async function googleRequest(
  token: string,
  service: keyof typeof HOSTS,
  path: string,
  init: RequestInit = {},
  accepted: number[] = [],
): Promise<any> {
  if (!path.startsWith("/") || path.startsWith("//"))
    throw new DataError(
      "INVALID_GOOGLE_PATH",
      "The Google request path is invalid.",
    );
  const url = new URL(path, HOSTS[service]);
  if (url.origin !== HOSTS[service])
    throw new DataError(
      "INVALID_GOOGLE_PATH",
      "The Google request host is invalid.",
    );
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(url, {
    ...init,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(60000),
  });
  if (accepted.includes(response.status)) return { _status: response.status };
  if (!response.ok) {
    const retryable = response.status === 429 || response.status >= 500;
    throw new DataError(
      retryable ? "GOOGLE_UNAVAILABLE" : "GOOGLE_DESTINATION_ERROR",
      retryable
        ? "Google temporarily limited this destination. Delivery will be retried."
        : `Google refused this destination operation (${response.status}). Verify the selected file, project and permissions.`,
      retryable ? 503 : response.status === 404 ? 404 : 403,
      retryable ? 60 : undefined,
    );
  }
  return response.status === 204 ? {} : response.json();
}

const encoder = new TextEncoder();
export function randomSecret(prefix = "gma_live_"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return prefix + base64url(bytes);
}
export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
export async function sha256(value: string): Promise<string> {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  )
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("");
}
export async function sign(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return base64url(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", key, encoder.encode(value)),
    ),
  );
}
export function equalSecret(a: string, b: string): boolean {
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return difference === 0;
}
export async function dashboardToken(
  orgId: string,
  userId: string,
  secret: string,
  workspaceId = orgId,
): Promise<string> {
  const payload = base64url(
    encoder.encode(
      JSON.stringify({
        orgId,
        workspaceId,
        userId,
        exp: Math.floor(Date.now() / 1000) + 60,
        aud: "getmcpads-data-dashboard",
      }),
    ),
  );
  return `${payload}.${await sign(payload, secret)}`;
}
export async function readDashboardToken(
  token: string,
  secret: string,
): Promise<{ orgId: string; userId: string; workspaceId: string } | null> {
  try {
    const parts = token.split(".");
    if (
      parts.length !== 2 ||
      !equalSecret(await sign(parts[0], secret), parts[1])
    )
      return null;
    const body = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(
          atob(parts[0].replaceAll("-", "+").replaceAll("_", "/")),
          (c) => c.charCodeAt(0),
        ),
      ),
    );
    if (
      body.aud !== "getmcpads-data-dashboard" ||
      !Number.isFinite(body.exp) ||
      body.exp <= Date.now() / 1000 ||
      body.exp > Date.now() / 1000 + 65
    )
      return null;
    if (
      typeof body.orgId !== "string" ||
      typeof body.userId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(body.orgId) ||
      !/^[0-9a-f-]{36}$/i.test(body.userId)
    )
      return null;
    if(body.workspaceId!==undefined && (typeof body.workspaceId!=="string" || !/^[0-9a-f-]{36}$/i.test(body.workspaceId))) return null;
    return { orgId: body.orgId, userId: body.userId,workspaceId:body.workspaceId??body.orgId };
  } catch {
    return null;
  }
}

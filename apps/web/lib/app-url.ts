export function appUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL;
  if (explicit) return explicit.replace(/\/+$/, "");
  return "http://localhost:3000";
}

export function oauthRedirectBase(): string {
  const pinned = process.env.OAUTH_REDIRECT_BASE_URL;
  if (pinned) return pinned.replace(/\/+$/, "");
  return appUrl();
}

export function oauthRedirectUri(platform: string): string {
  return `${oauthRedirectBase()}/oauth/${platform}/callback`;
}

export const ROUND_TRIP_COOKIE_PATH = "/oauth";

const SHARED_NAMES = {
  state: "gma_oauth_state",
  verifier: "gma_oauth_verifier",
  googleClient: "gma_oauth_google_client",
  intent: "gma_connection_intent",
  return: "gma_return",
} as const;
export type RoundTripCookie = keyof typeof SHARED_NAMES;
const KINDS = Object.keys(SHARED_NAMES) as RoundTripCookie[];

const PLATFORM = /^[a-z0-9_]{1,40}$/;
export const isRoundTripPlatform = (platform: string) => PLATFORM.test(platform);

export function roundTripCookieName(kind: RoundTripCookie, platform: string): string {
  if (!isRoundTripPlatform(platform)) throw new Error("A round trip cookie needs a platform.");
  return `${SHARED_NAMES[kind]}_${platform}`;
}

export const sharedRoundTripCookieName = (kind: RoundTripCookie): string => SHARED_NAMES[kind];

const WORKSPACE_COOKIES: Record<string, string> = {
  amazon_ads: "gma_amazon_workspace",
  apple_ads: "gma_apple_workspace",
  linkedin_ads: "gma_linkedin_workspace",
  reddit_ads: "gma_reddit_workspace",
};
export const workspaceCookieName = (platform: string): string | undefined =>
  Object.hasOwn(WORKSPACE_COOKIES, platform) ? WORKSPACE_COOKIES[platform] : undefined;

type CookieReader = { get(name: string): { value: string } | undefined; has(name: string): boolean };
type CookieWriter = { delete(options: { name: string; path: string }): unknown };

export type RoundTripCookies = {
  shared: boolean;
  get(kind: RoundTripCookie): string | undefined;
  clear(cookies: CookieWriter): void;
};

export function roundTripCookies(jar: CookieReader, platform: string): RoundTripCookies {
  const valid = isRoundTripPlatform(platform);
  const own = (kind: RoundTripCookie) => (valid ? roundTripCookieName(kind, platform) : undefined);
  const sharedState = jar.get(SHARED_NAMES.state)?.value;
  const shared = valid && !jar.has(own("state")!) && sharedState !== undefined && sharedState.startsWith(`${platform}:`);
  const name = (kind: RoundTripCookie) => (shared ? SHARED_NAMES[kind] : own(kind));
  return {
    shared,
    get(kind) {
      const cookie = name(kind);
      return cookie ? jar.get(cookie)?.value : undefined;
    },
    clear(cookies) {
      const names: string[] = [];
      for (const kind of KINDS) {
        if (kind === "googleClient") {
          for (const cookie of [own(kind), shared ? SHARED_NAMES[kind] : undefined]) if (cookie && jar.has(cookie)) names.push(cookie);
          continue;
        }
        const cookie = own(kind);
        if (cookie) names.push(cookie);
        if (shared) names.push(SHARED_NAMES[kind]);
      }
      const workspace = workspaceCookieName(platform);
      if (workspace) names.push(workspace);
      for (const cookie of names) cookies.delete({ name: cookie, path: ROUND_TRIP_COOKIE_PATH });
    },
  };
}

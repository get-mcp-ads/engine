export const NO_REDIRECT = "manual" as const;

export function refuseRedirect(response: Response, api: string): void {
  if (response.status < 300 || response.status >= 400) return;
  const target = response.headers.get("location") ?? "an undisclosed location";
  throw new Error(
    `${api} answered ${response.status} redirecting to ${target}. Redirects are never followed, ` +
      `because the authorisation header would travel with them. This usually means the endpoint moved ` +
      `or the session expired.`,
  );
}

import { appUrl } from "./app-url";

export const APP_URL = appUrl();

export function appLink(path: string): string {
  return `${APP_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

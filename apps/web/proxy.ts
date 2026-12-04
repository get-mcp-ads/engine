import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER } from "@/lib/auth/paths";
import { SESSION_COOKIE, readSessionToken } from "@/lib/auth/session";

const PROTECTED = ["/dashboard", "/launcher", "/exports", "/organization-access"];

export default function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.set(PATH_HEADER, `${pathname}${search}`);

  if (PROTECTED.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    if (!readSessionToken(request.cookies.get(SESSION_COOKIE)?.value)) {
      const url = request.nextUrl.clone();
      url.pathname = "/sign-in";
      url.search = `?redirect_url=${encodeURIComponent(`${pathname}${search}`)}`;
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)"],
};

import type { NextRequest } from "next/server";
import { donePage } from "@/lib/oauth/done-page";

export function GET(request: NextRequest) {
  return donePage(request.nextUrl.searchParams.get("connection"));
}

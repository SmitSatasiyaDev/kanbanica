import { getSessionCookie } from "better-auth/cookies";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { loginUrl } from "@/lib/return-path";

// Next 16's name for middleware. Orbit pages can't read their own path on the
// server, so this is the one place that keeps the return path: a request with
// no session cookie goes to /login?next=<path>.
//
// Optimistic only: it checks that a cookie is present, never that it is valid
// (no database access). A present but expired cookie passes, and then
// requireAdmin() sends the user to /login without `next`. It never grants
// access; requireAdmin() stays the real check.
export function proxy(request: NextRequest): NextResponse {
  if (getSessionCookie(request)) {
    return NextResponse.next();
  }
  const { pathname, search } = request.nextUrl;
  return NextResponse.redirect(
    new URL(loginUrl(pathname + search), request.url)
  );
}

export const config = {
  matcher: ["/orbit", "/orbit/:path*"],
};

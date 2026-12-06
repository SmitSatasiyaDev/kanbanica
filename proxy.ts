import { getSessionCookie } from "better-auth/cookies";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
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
  // Built on APP_URL like the other redirects in the app's route handlers
  // (app/api/join, app/api/invite), not on request.url: behind a reverse proxy
  // request.url carries the internal host, not the public one.
  return NextResponse.redirect(
    new URL(loginUrl(pathname + search), env.APP_URL)
  );
}

export const config = {
  matcher: ["/orbit", "/orbit/:path*"],
};

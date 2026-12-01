import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { isValidInviteToken, setPendingJoin } from "@/lib/pending-join";

/**
 * A logged-out visitor who opened `/join/[token]` is redirected here so the
 * shared-invite token can be stashed in an httpOnly cookie (only possible in a
 * route handler / server action, not during a page render). We then send them
 * to `/login`; after they authenticate via any method, `/post-auth` sends them
 * back to the `/join/[token]` confirmation card. Stashing is harmless: it never
 * joins anyone, the user must click "Join workspace" on the card.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  if (isValidInviteToken(token)) {
    await setPendingJoin(token);
  }
  return NextResponse.redirect(new URL("/login", env.APP_URL));
}

import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import {
  clearPendingJoin,
  isValidInviteToken,
  readPendingJoin,
} from "@/lib/pending-join";

/**
 * Reads and clears the pending shared-invite-link cookie after authentication
 * (in a route handler since cookie mutations aren't allowed during page
 * render). It never joins: it only redirects to the `/join/[token]`
 * confirmation card, where the user must click "Join workspace". Limit, expiry
 * and exhaustion errors are shown there, by the join page and the card.
 */
export async function GET() {
  const token = await readPendingJoin();
  await clearPendingJoin();

  if (token && isValidInviteToken(token)) {
    return NextResponse.redirect(
      new URL(`/join/${encodeURIComponent(token)}`, env.APP_URL)
    );
  }

  return NextResponse.redirect(new URL("/post-auth", env.APP_URL));
}

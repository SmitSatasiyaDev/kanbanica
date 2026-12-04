// How recently the user must have signed in to delete their account. Measured
// from `session.createdAt`, so it works the same for password, magic-link and
// Google sign-ins. Not in a "use server" file: those cannot export constants.
export const REAUTH_MAX_AGE_MS = 10 * 60 * 1000;

// `string` is accepted because a session that went through JSON (a serialized
// or cached session payload) carries dates as ISO strings. An unparseable date
// is never "recent".
export function isRecentSignIn(
  sessionCreatedAt: Date | string,
  now: number = Date.now()
): boolean {
  const createdAt = new Date(sessionCreatedAt).getTime();
  if (Number.isNaN(createdAt)) {
    return false;
  }
  return now - createdAt <= REAUTH_MAX_AGE_MS;
}

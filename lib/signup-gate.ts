import type { BetterAuthOptions } from "better-auth";
import {
  SIGNUP_INVITE_ONLY_CODE,
  SIGNUP_INVITE_ONLY_MESSAGE,
} from "@/lib/auth-errors";
import { PENDING_INVITE_COOKIE, PENDING_JOIN_COOKIE } from "@/lib/pending-join";
import { evaluateSignup } from "@/lib/signup-policy";

type ValidateUserInfo = NonNullable<
  NonNullable<BetterAuthOptions["user"]>["validateUserInfo"]
>;

const REFUSED = {
  error: SIGNUP_INVITE_ONLY_CODE,
  errorDescription: SIGNUP_INVITE_ONLY_MESSAGE,
};

/**
 * Better Auth `user.validateUserInfo` gate. Better Auth calls it inside
 * `internalAdapter.createUser` for every sign-in method, so this is the one
 * place a brand-new user row is admitted or refused. Returning sign-ins and
 * account links are never re-checked, and admin-created users were already
 * permission-checked by the admin plugin.
 *
 * Errors are not caught on purpose: Better Auth turns a throw into a
 * `validation_failed` refusal, so a failing lookup never lets a user in.
 */
export const validateUserInfoGate: ValidateUserInfo = async (
  { user, source },
  ctx
) => {
  if (source.action !== "create-user") {
    return;
  }
  if (source.method === "admin") {
    return;
  }

  const email =
    typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
  if (!email) {
    return REFUSED;
  }

  const decision = await evaluateSignup({
    email,
    emailVerified: user.emailVerified === true,
    pendingJoinToken: ctx.getCookie(PENDING_JOIN_COOKIE) ?? null,
    pendingInviteToken: ctx.getCookie(PENDING_INVITE_COOKIE) ?? null,
  });
  return decision.allowed ? undefined : REFUSED;
};

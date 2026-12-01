"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { signInOtpIdentifier } from "@/lib/auth-code";
import { SIGNUP_INVITE_ONLY_CODE } from "@/lib/auth-errors";
import { env } from "@/lib/env";
import { getFallbackCode } from "@/lib/login-fallback";
import {
  LOGIN_PROOF_COOKIE,
  LOGIN_PROOF_MAX_AGE_SECONDS,
  loginProof,
} from "@/lib/login-proof";
import { PENDING_INVITE_COOKIE, PENDING_JOIN_COOKIE } from "@/lib/pending-join";
import { evaluateSignup } from "@/lib/signup-policy";

/**
 * "Sign in here instead": the visitor chooses to finish the login in THIS
 * browser. A brand-new email that this browser cannot admit (no invitation
 * here) is sent back to the code page with the code still valid, so it can
 * still be typed in the browser that holds the invitation. Otherwise we claim
 * the login request for this browser (same cookie the requesting browser got),
 * retire the sign-in code so it can't also be used elsewhere, and hand over to
 * the normal magic-link verification, where the sign-up gate runs again.
 */
export async function continueInThisBrowser(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const fallback = await getFallbackCode(token);
  if (!fallback.ok) {
    redirect("/login/code?token=invalid");
  }

  const { internalAdapter } = await auth.$context;

  const existing = await internalAdapter.findUserByEmail(fallback.email);
  if (!existing) {
    const jar = await cookies();
    const decision = await evaluateSignup({
      email: fallback.email.toLowerCase(),
      emailVerified: true,
      pendingJoinToken: jar.get(PENDING_JOIN_COOKIE)?.value ?? null,
      pendingInviteToken: jar.get(PENDING_INVITE_COOKIE)?.value ?? null,
    });
    if (!decision.allowed) {
      redirect(
        `/login/code?token=${encodeURIComponent(token)}&error=${SIGNUP_INVITE_ONLY_CODE}`
      );
    }
  }

  await internalAdapter.deleteVerificationByIdentifier(
    signInOtpIdentifier(fallback.email)
  );

  (await cookies()).set(LOGIN_PROOF_COOKIE, loginProof(token), {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
    maxAge: LOGIN_PROOF_MAX_AGE_SECONDS,
  });

  redirect(
    `/api/auth/magic-link/verify?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent("/post-auth")}&errorCallbackURL=${encodeURIComponent("/login")}`
  );
}

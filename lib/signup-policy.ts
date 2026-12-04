import { and, eq, gt, isNull, or } from "drizzle-orm";
import { workspace, workspaceMember } from "@/db/schema";
import { db } from "@/lib/db";
import { isPasswordSignupEnabled } from "@/lib/integration-settings";
import { getInviteLinkState } from "@/lib/invite-link";
import { isValidInviteToken } from "@/lib/pending-join";
import { hasAnyUser } from "@/lib/setup";

/**
 * Who may create a brand-new account. With the password sign-up switch on the
 * instance is open to every sign-in method; with it off the instance is
 * invite-only. Existing users never reach this: Better Auth only creates a
 * user row when no account with the email exists.
 */

export type SignupInput = {
  email: string;
  emailVerified: boolean;
  pendingJoinToken: string | null;
  pendingInviteToken: string | null;
};

export type SignupAllowReason =
  | "open"
  | "bootstrap"
  | "invited_email"
  | "invite_token"
  | "invite_link";

export type SignupDecision =
  | { allowed: true; reason: SignupAllowReason }
  | { allowed: false };

/** Checks run in order; the first one that allows wins. */
export async function evaluateSignup(
  input: SignupInput,
  now: Date = new Date()
): Promise<SignupDecision> {
  if (await isPasswordSignupEnabled()) {
    return { allowed: true, reason: "open" };
  }
  // An empty instance is already claimable through /setup.
  if (!(await hasAnyUser())) {
    return { allowed: true, reason: "bootstrap" };
  }

  const email = input.email.toLowerCase();

  // Only a verified email proves the caller owns the invited address.
  if (input.emailVerified && (await hasOpenEmailInvite(email, now))) {
    return { allowed: true, reason: "invited_email" };
  }

  const inviteToken = input.pendingInviteToken;
  if (
    inviteToken &&
    isValidInviteToken(inviteToken) &&
    (await inviteTokenAdmits(inviteToken, email, now))
  ) {
    return { allowed: true, reason: "invite_token" };
  }

  const joinToken = input.pendingJoinToken;
  if (
    joinToken &&
    isValidInviteToken(joinToken) &&
    (await inviteLinkAdmits(joinToken, now))
  ) {
    return { allowed: true, reason: "invite_link" };
  }

  return { allowed: false };
}

async function hasOpenEmailInvite(email: string, now: Date): Promise<boolean> {
  const rows = await db
    .select({ id: workspaceMember.id })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(
      and(
        eq(workspaceMember.email, email),
        eq(workspaceMember.status, "INVITED"),
        eq(workspace.status, "ACTIVE"),
        or(
          isNull(workspaceMember.inviteExpiresAt),
          gt(workspaceMember.inviteExpiresAt, now)
        )
      )
    )
    .limit(1);
  return rows.length > 0;
}

async function inviteTokenAdmits(
  token: string,
  email: string,
  now: Date
): Promise<boolean> {
  const [row] = await db
    .select({
      status: workspaceMember.status,
      email: workspaceMember.email,
      inviteExpiresAt: workspaceMember.inviteExpiresAt,
      workspaceStatus: workspace.status,
    })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.inviteToken, token))
    .limit(1);
  if (!row) {
    return false;
  }
  return (
    row.status === "INVITED" &&
    row.workspaceStatus === "ACTIVE" &&
    (row.inviteExpiresAt === null ||
      row.inviteExpiresAt.getTime() > now.getTime()) &&
    (row.email === null || row.email.toLowerCase() === email)
  );
}

async function inviteLinkAdmits(token: string, now: Date): Promise<boolean> {
  const [row] = await db
    .select({
      status: workspace.status,
      inviteLinkToken: workspace.inviteLinkToken,
      inviteLinkExpiresAt: workspace.inviteLinkExpiresAt,
      inviteLinkMaxUses: workspace.inviteLinkMaxUses,
      inviteLinkUses: workspace.inviteLinkUses,
    })
    .from(workspace)
    .where(eq(workspace.inviteLinkToken, token))
    .limit(1);
  if (!row || row.status !== "ACTIVE") {
    return false;
  }
  return (
    getInviteLinkState(
      {
        token: row.inviteLinkToken,
        expiresAt: row.inviteLinkExpiresAt,
        maxUses: row.inviteLinkMaxUses,
        uses: row.inviteLinkUses,
      },
      now
    ) === "active"
  );
}

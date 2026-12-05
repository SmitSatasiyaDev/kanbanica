"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { auth } from "@/lib/auth";
import type { RepoBindingView } from "@/lib/git/binding-types";
import { webActor } from "@/lib/services/actor";
import {
  connectRepository,
  listRepoBindings,
  regenerateWebhookSecret,
  removeRepository,
  revokePreviousSecret,
  setAutoStatus,
  setCardKeyPrefix,
} from "@/lib/services/git-binding-service";

// GitHub repository bindings (Workspace Settings -> Integrations) and the card
// key prefix. Only workspace Owners and Admins pass the service. The plain
// webhook secret is returned by connect and regenerate once and is never
// logged, audited or stored.

const idSchema = z.string().min(1).max(100);
const repoSchema = z.string().max(300);
const prefixSchema = z.string().max(50).nullable();

const UNAUTHORIZED = { error: "Unauthorized" } as const;
const INVALID = { error: "Invalid request" } as const;

async function getSession() {
  return await auth.api.getSession({ headers: await headers() });
}

type SessionUser = NonNullable<Awaited<ReturnType<typeof getSession>>>["user"];

// One audit row for a secret-bearing write. The repository name only: never the
// secret, a ciphertext or the webhook URL.
async function auditBinding(
  user: SessionUser,
  action: string,
  description: string,
  bindingId: string,
  repo: string
) {
  await audit({
    action: `github.binding.${action}`,
    actorEmail: user.email,
    actorId: user.id,
    description: `${description} ${repo}`,
    entityId: bindingId,
    entityType: "git_repository_link",
    metadata: { repo },
  });
}

export async function listRepoBindingsAction(
  workspaceId: string
): Promise<{ ok: true; bindings: RepoBindingView[] } | { error: string }> {
  const session = await getSession();
  if (!session) {
    return UNAUTHORIZED;
  }
  const id = idSchema.safeParse(workspaceId);
  if (!id.success) {
    return INVALID;
  }
  return await listRepoBindings(webActor(session), id.data);
}

export async function connectRepositoryAction(
  workspaceId: string,
  repo: string
): Promise<
  { ok: true; binding: RepoBindingView; secret: string } | { error: string }
> {
  const session = await getSession();
  if (!session) {
    return UNAUTHORIZED;
  }
  const ids = z
    .object({ workspaceId: idSchema, repo: repoSchema })
    .safeParse({ workspaceId, repo });
  if (!ids.success) {
    return INVALID;
  }
  const result = await connectRepository(
    webActor(session),
    ids.data.workspaceId,
    ids.data.repo
  );
  if ("ok" in result) {
    await auditBinding(
      session.user,
      "connected",
      "Connected GitHub repository",
      result.binding.id,
      result.binding.repoFullName
    );
  }
  return result;
}

export async function regenerateWebhookSecretAction(
  bindingId: string
): Promise<
  | { ok: true; secret: string; previousActiveUntil: string | null }
  | { error: string }
> {
  const session = await getSession();
  if (!session) {
    return UNAUTHORIZED;
  }
  const id = idSchema.safeParse(bindingId);
  if (!id.success) {
    return INVALID;
  }
  const result = await regenerateWebhookSecret(webActor(session), id.data);
  if (!("ok" in result)) {
    return result;
  }
  await auditBinding(
    session.user,
    "secret_regenerated",
    "Regenerated the webhook secret of",
    id.data,
    result.repo
  );
  return {
    ok: true,
    secret: result.secret,
    previousActiveUntil: result.previousActiveUntil,
  };
}

export async function revokePreviousSecretAction(
  bindingId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await getSession();
  if (!session) {
    return UNAUTHORIZED;
  }
  const id = idSchema.safeParse(bindingId);
  if (!id.success) {
    return INVALID;
  }
  const result = await revokePreviousSecret(webActor(session), id.data);
  if (!("ok" in result)) {
    return result;
  }
  await auditBinding(
    session.user,
    "previous_secret_revoked",
    "Stopped accepting the old webhook secret of",
    id.data,
    result.repo
  );
  return { ok: true };
}

export async function setAutoStatusAction(
  bindingId: string,
  on: boolean
): Promise<{ ok: true } | { error: string }> {
  const session = await getSession();
  if (!session) {
    return UNAUTHORIZED;
  }
  const input = z
    .object({ bindingId: idSchema, on: z.boolean() })
    .safeParse({ bindingId, on });
  if (!input.success) {
    return INVALID;
  }
  return await setAutoStatus(
    webActor(session),
    input.data.bindingId,
    input.data.on
  );
}

export async function removeRepositoryAction(
  bindingId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await getSession();
  if (!session) {
    return UNAUTHORIZED;
  }
  const id = idSchema.safeParse(bindingId);
  if (!id.success) {
    return INVALID;
  }
  const result = await removeRepository(webActor(session), id.data);
  if (!("ok" in result)) {
    return result;
  }
  await auditBinding(
    session.user,
    "removed",
    "Removed GitHub repository",
    id.data,
    result.repo
  );
  return { ok: true };
}

export async function setCardKeyPrefixAction(
  workspaceId: string,
  prefix: string | null
): Promise<{ ok: true; prefix: string | null } | { error: string }> {
  const session = await getSession();
  if (!session) {
    return UNAUTHORIZED;
  }
  const input = z
    .object({ workspaceId: idSchema, prefix: prefixSchema })
    .safeParse({ workspaceId, prefix });
  if (!input.success) {
    return INVALID;
  }
  return await setCardKeyPrefix(
    webActor(session),
    input.data.workspaceId,
    input.data.prefix
  );
}

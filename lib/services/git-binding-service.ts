import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import { gitRepositoryLink, gitWebhookDelivery, workspace } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import type { RepoBindingView } from "@/lib/git/binding-types";
import {
  MAX_REPOSITORIES_PER_WORKSPACE,
  SECRET_GRACE_MS,
} from "@/lib/git/binding-types";
import {
  CARD_KEY_PREFIX_ERROR,
  normalizeCardKeyPrefix,
} from "@/lib/git/card-keys";
import { normalizeRepoFullName } from "@/lib/git/github-repo";
import { isGithubWebhooksEnabled } from "@/lib/integration-settings";
import { consumeRateLimits } from "@/lib/rate-limit-db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";
import { actorWorkspaceRole } from "@/lib/services/actor-access";
import type { TaskServiceError } from "@/lib/services/task-service";

// GitHub repository bindings of a workspace: who may connect a repository, the
// per-binding webhook secret (AES-256-GCM at rest, shown once, rotated with a
// 24-hour grace period), the platform switch gate and the card key prefix. The
// webhook receiver (Task 8) reads a binding through `loadBindingForWebhook` and
// keeps its delivery log through the claim functions at the end of this file.
//
// Every write here is for a signed-in web user who is Owner or Admin of the
// binding's workspace. A token or agent actor is refused before anything is
// read: these functions return a plain-text secret.

export type { RepoBindingView };
export { MAX_REPOSITORIES_PER_WORKSPACE, SECRET_GRACE_MS };

// Secret changes per user and hour (connect and regenerate), fail closed.
export const SECRET_CHANGES_PER_HOUR = 20;
const SECRET_WINDOW_MS = 3_600_000;
// A delivery claim that stays unfinished this long is taken over by the next
// delivery (a crash or a restart must not lose the event for good).
export const CLAIM_LEASE_MS = 120_000;

const FORBIDDEN: TaskServiceError = { error: "Forbidden" };
const NOT_FOUND: TaskServiceError = { error: "Repository not found" };
const SWITCH_OFF_ERROR = "GitHub webhooks are turned off for this instance.";
const INVALID_REPO_ERROR =
  "Enter the repository as owner/name, for example acme/web.";
const DUPLICATE_ERROR =
  "That repository is already connected to this workspace.";
const LIMIT_ERROR = `A workspace can connect at most ${MAX_REPOSITORIES_PER_WORKSPACE} repositories.`;
const RATE_LIMIT_ERROR = "Too many secret changes. Try again later.";

type LinkRow = typeof gitRepositoryLink.$inferSelect;

export function generateWebhookSecret(): string {
  return randomBytes(32).toString("base64url");
}

function integrationsPath(workspaceId: string): string[] {
  return [`/${workspaceId}/settings/integrations`];
}

function webhookUrl(bindingId: string): string {
  return `${env.APP_URL.replace(/\/+$/u, "")}/api/integrations/github/${bindingId}/webhook`;
}

// The plain secret, or null when the ciphertext cannot be read (APP_SECRET was
// rotated, or the value is damaged). Never logs.
function tryDecrypt(ciphertext: string): string | null {
  try {
    return decryptSecret(ciphertext);
  } catch {
    return null;
  }
}

function toView(row: LinkRow, now: Date): RepoBindingView {
  const previousActive =
    row.previousSecretEncrypted !== null &&
    row.previousSecretExpiresAt !== null &&
    row.previousSecretExpiresAt.getTime() > now.getTime();
  return {
    id: row.id,
    repoFullName: row.repoFullName,
    autoStatus: row.autoStatus,
    webhookUrl: webhookUrl(row.id),
    lastDeliveryAt: row.lastDeliveryAt?.toISOString() ?? null,
    // The current secret only: a dead previous secret never makes the binding
    // look broken, since "Regenerate secret" is the way out of both.
    secretReadable: tryDecrypt(row.webhookSecretEncrypted) !== null,
    previousSecretActiveUntil: previousActive
      ? (row.previousSecretExpiresAt as Date).toISOString()
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

// A web user who is Owner or Admin of the workspace.
async function requireWorkspaceAdmin(
  actor: Actor,
  workspaceId: string
): Promise<TaskServiceError | null> {
  if (actor.source !== "web") {
    return FORBIDDEN;
  }
  const role = await actorWorkspaceRole(actor, workspaceId);
  return role === "OWNER" || role === "ADMIN" ? null : FORBIDDEN;
}

// The binding row for an action that names a binding. Its workspace comes from
// this row, never from the caller. Someone who is not in that workspace at all
// gets "not found", so a binding id says nothing about other workspaces.
async function loadAdminBinding(
  actor: Actor,
  bindingId: string
): Promise<{ binding: LinkRow } | TaskServiceError> {
  if (actor.source !== "web") {
    return FORBIDDEN;
  }
  const [binding] = await db
    .select()
    .from(gitRepositoryLink)
    .where(eq(gitRepositoryLink.id, bindingId))
    .limit(1);
  if (!binding) {
    return NOT_FOUND;
  }
  const role = await actorWorkspaceRole(actor, binding.workspaceId);
  if (role === null) {
    return NOT_FOUND;
  }
  return role === "OWNER" || role === "ADMIN" ? { binding } : FORBIDDEN;
}

// Counts one secret change for the user. A limiter outage refuses the change.
async function secretChangeAllowed(actor: Actor): Promise<boolean> {
  try {
    const [decision] = await consumeRateLimits([
      {
        key: `github-secret:${actor.userId}`,
        limit: SECRET_CHANGES_PER_HOUR,
        windowMs: SECRET_WINDOW_MS,
      },
    ]);
    return decision?.ok === true;
  } catch {
    return false;
  }
}

export async function listRepoBindings(
  actor: Actor,
  workspaceId: string
): Promise<{ ok: true; bindings: RepoBindingView[] } | TaskServiceError> {
  const denied = await requireWorkspaceAdmin(actor, workspaceId);
  if (denied) {
    return denied;
  }
  const rows = await db
    .select()
    .from(gitRepositoryLink)
    .where(eq(gitRepositoryLink.workspaceId, workspaceId))
    .orderBy(asc(gitRepositoryLink.createdAt), asc(gitRepositoryLink.id));
  const now = new Date();
  return { ok: true, bindings: rows.map((row) => toView(row, now)) };
}

// Binds a repository. The plain secret is in the result and nowhere else: it is
// stored only as ciphertext and cannot be read back.
export async function connectRepository(
  actor: Actor,
  workspaceId: string,
  repo: string
): Promise<
  { ok: true; binding: RepoBindingView; secret: string } | TaskServiceError
> {
  const denied = await requireWorkspaceAdmin(actor, workspaceId);
  if (denied) {
    return denied;
  }
  if (!(await isGithubWebhooksEnabled())) {
    return { error: SWITCH_OFF_ERROR };
  }
  const repoFullName = normalizeRepoFullName(repo);
  if (!repoFullName) {
    return { error: INVALID_REPO_ERROR };
  }
  if (!(await secretChangeAllowed(actor))) {
    return { error: RATE_LIMIT_ERROR };
  }

  const secret = generateWebhookSecret();
  const now = new Date();
  const values = {
    id: randomUUID(),
    workspaceId,
    provider: "github" as const,
    repoFullName,
    webhookSecretEncrypted: encryptSecret(secret),
    previousSecretEncrypted: null,
    previousSecretExpiresAt: null,
    autoStatus: true,
    createdBy: actor.userId,
    lastDeliveryAt: null,
    createdAt: now,
    updatedAt: now,
  };

  const outcome = await db.transaction(
    async (tx): Promise<TaskServiceError | null> => {
      // The workspace row serializes connects, so two at once cannot both pass
      // the count below and make 21.
      const [ws] = await tx
        .select({ id: workspace.id })
        .from(workspace)
        .where(eq(workspace.id, workspaceId))
        .for("update");
      if (!ws) {
        return { error: "Workspace not found" };
      }
      const existing = await tx
        .select({ repoFullName: gitRepositoryLink.repoFullName })
        .from(gitRepositoryLink)
        .where(
          and(
            eq(gitRepositoryLink.workspaceId, workspaceId),
            eq(gitRepositoryLink.provider, "github")
          )
        );
      if (existing.some((row) => row.repoFullName === repoFullName)) {
        return { error: DUPLICATE_ERROR };
      }
      if (existing.length >= MAX_REPOSITORIES_PER_WORKSPACE) {
        return { error: LIMIT_ERROR };
      }
      await tx.insert(gitRepositoryLink).values(values);
      return null;
    }
  );
  if (outcome) {
    return outcome;
  }

  await refreshWorkspace(workspaceId, integrationsPath(workspaceId));
  return { ok: true, binding: toView(values, now), secret };
}

// Rotates the secret. The current one keeps working for 24 hours as the
// previous secret, unless it is unreadable: a ciphertext that cannot be decrypted
// proves nothing, so it is dropped rather than kept as a dead "previous".
export async function regenerateWebhookSecret(
  actor: Actor,
  bindingId: string
): Promise<
  | {
      ok: true;
      secret: string;
      previousActiveUntil: string | null;
      repo: string;
    }
  | TaskServiceError
> {
  const found = await loadAdminBinding(actor, bindingId);
  if ("error" in found) {
    return found;
  }
  const { binding } = found;
  if (!(await isGithubWebhooksEnabled())) {
    return { error: SWITCH_OFF_ERROR };
  }
  if (!(await secretChangeAllowed(actor))) {
    return { error: RATE_LIMIT_ERROR };
  }

  const secret = generateWebhookSecret();
  const encrypted = encryptSecret(secret);
  const now = new Date();

  const outcome = await db.transaction(
    async (tx): Promise<{ previousActiveUntil: string | null } | null> => {
      // Locked, so two rotations at once cannot both read the same current
      // secret and lose one of the secrets that was shown to an admin.
      const [row] = await tx
        .select()
        .from(gitRepositoryLink)
        .where(eq(gitRepositoryLink.id, bindingId))
        .for("update");
      if (!row) {
        return null;
      }
      const keepCurrent = tryDecrypt(row.webhookSecretEncrypted) !== null;
      const previousExpiresAt = keepCurrent
        ? new Date(now.getTime() + SECRET_GRACE_MS)
        : null;
      await tx
        .update(gitRepositoryLink)
        .set({
          webhookSecretEncrypted: encrypted,
          previousSecretEncrypted: keepCurrent
            ? row.webhookSecretEncrypted
            : null,
          previousSecretExpiresAt: previousExpiresAt,
          updatedAt: now,
        })
        .where(eq(gitRepositoryLink.id, bindingId));
      return { previousActiveUntil: previousExpiresAt?.toISOString() ?? null };
    }
  );
  if (!outcome) {
    return NOT_FOUND;
  }

  await refreshWorkspace(
    binding.workspaceId,
    integrationsPath(binding.workspaceId)
  );
  return {
    ok: true,
    secret,
    previousActiveUntil: outcome.previousActiveUntil,
    repo: binding.repoFullName,
  };
}

// Ends the grace period at once. Allowed while the switch is off.
export async function revokePreviousSecret(
  actor: Actor,
  bindingId: string
): Promise<{ ok: true; repo: string } | TaskServiceError> {
  const found = await loadAdminBinding(actor, bindingId);
  if ("error" in found) {
    return found;
  }
  const { binding } = found;
  await db
    .update(gitRepositoryLink)
    .set({
      previousSecretEncrypted: null,
      previousSecretExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(eq(gitRepositoryLink.id, bindingId));
  await refreshWorkspace(
    binding.workspaceId,
    integrationsPath(binding.workspaceId)
  );
  return { ok: true, repo: binding.repoFullName };
}

export async function setAutoStatus(
  actor: Actor,
  bindingId: string,
  on: boolean
): Promise<{ ok: true } | TaskServiceError> {
  const found = await loadAdminBinding(actor, bindingId);
  if ("error" in found) {
    return found;
  }
  await db
    .update(gitRepositoryLink)
    .set({ autoStatus: on, updatedAt: new Date() })
    .where(eq(gitRepositoryLink.id, bindingId));
  await refreshWorkspace(
    found.binding.workspaceId,
    integrationsPath(found.binding.workspaceId)
  );
  return { ok: true };
}

// Allowed while the switch is off. The delivery log goes with the binding
// (cascade); links already on cards stay.
export async function removeRepository(
  actor: Actor,
  bindingId: string
): Promise<{ ok: true; repo: string } | TaskServiceError> {
  const found = await loadAdminBinding(actor, bindingId);
  if ("error" in found) {
    return found;
  }
  const { binding } = found;
  await db.delete(gitRepositoryLink).where(eq(gitRepositoryLink.id, bindingId));
  await refreshWorkspace(
    binding.workspaceId,
    integrationsPath(binding.workspaceId)
  );
  return { ok: true, repo: binding.repoFullName };
}

// The letters in front of a card number (`KAN-12`). Null or a blank string
// clears it. Not gated by the GitHub switch: keys work without GitHub. Changing
// it changes nothing stored; old keys just stop matching.
export async function setCardKeyPrefix(
  actor: Actor,
  workspaceId: string,
  prefix: string | null
): Promise<{ ok: true; prefix: string | null } | TaskServiceError> {
  const denied = await requireWorkspaceAdmin(actor, workspaceId);
  if (denied) {
    return denied;
  }
  let next: string | null = null;
  if (prefix !== null && prefix.trim() !== "") {
    next = normalizeCardKeyPrefix(prefix);
    if (next === null) {
      return { error: CARD_KEY_PREFIX_ERROR };
    }
  }
  await db
    .update(workspace)
    .set({ cardKeyPrefix: next, updatedAt: new Date() })
    .where(eq(workspace.id, workspaceId));
  // The prefix shows in the task header of every page, so the layout refreshes.
  await refreshWorkspace(workspaceId);
  return { ok: true, prefix: next };
}

// ─── For the webhook receiver ────────────────────────────────────────────────

export type WebhookBinding = {
  id: string;
  workspaceId: string;
  repoFullName: string;
  autoStatus: boolean;
  cardKeyPrefix: string | null;
  // The current secret first, then the previous one while its grace period
  // lasts. Plain text, for the signature check only.
  secrets: string[];
};

// The binding for a delivery, joined to its workspace (which must be ACTIVE) for
// the card key prefix. Null when there is no such binding. "unreadable" only
// when the CURRENT secret cannot be decrypted; a previous secret that fails is
// dropped without a word, so a rotation after an APP_SECRET change recovers at
// once. Logs nothing: the caller logs the unreadable case.
export async function loadBindingForWebhook(
  id: string
): Promise<WebhookBinding | null | "unreadable"> {
  const [row] = await db
    .select({
      id: gitRepositoryLink.id,
      workspaceId: gitRepositoryLink.workspaceId,
      repoFullName: gitRepositoryLink.repoFullName,
      autoStatus: gitRepositoryLink.autoStatus,
      cardKeyPrefix: workspace.cardKeyPrefix,
      webhookSecretEncrypted: gitRepositoryLink.webhookSecretEncrypted,
      previousSecretEncrypted: gitRepositoryLink.previousSecretEncrypted,
      previousSecretExpiresAt: gitRepositoryLink.previousSecretExpiresAt,
    })
    .from(gitRepositoryLink)
    .innerJoin(workspace, eq(workspace.id, gitRepositoryLink.workspaceId))
    .where(and(eq(gitRepositoryLink.id, id), eq(workspace.status, "ACTIVE")))
    .limit(1);
  if (!row) {
    return null;
  }
  const current = tryDecrypt(row.webhookSecretEncrypted);
  if (current === null) {
    return "unreadable";
  }
  const secrets = [current];
  if (
    row.previousSecretEncrypted !== null &&
    row.previousSecretExpiresAt !== null &&
    row.previousSecretExpiresAt.getTime() > Date.now()
  ) {
    const previous = tryDecrypt(row.previousSecretEncrypted);
    if (previous !== null) {
      secrets.push(previous);
    }
  }
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    repoFullName: row.repoFullName,
    autoStatus: row.autoStatus,
    cardKeyPrefix: row.cardKeyPrefix,
    secrets,
  };
}

// Claims one delivery for this binding. True when the caller should apply the
// event: the delivery is new, or an earlier claim of it was never finished and
// is older than the lease (a crash or restart mid-apply). False for a repeat:
// the same delivery id, or the same body under another delivery id (the header
// is not signed, so a replayed body must not pass with a fresh id).
//
// `claimedAt` is the caller's own time (`new Date()` at the claim). It becomes the
// claim's `received_at`, which is the lease: pass the same value to
// `releaseDelivery`, so a request that failed late cannot free a lease another
// request took over meanwhile.
export async function claimDelivery(
  bindingId: string,
  deliveryId: string,
  bodySha256: string,
  claimedAt: Date
): Promise<boolean> {
  const now = claimedAt;
  // Conflict on either unique key (the delivery id or the body hash) does
  // nothing, so a replay under a fresh id is a repeat and not an error.
  const inserted = await db
    .insert(gitWebhookDelivery)
    .values({
      repoLinkId: bindingId,
      deliveryId,
      bodySha256,
      receivedAt: now,
      completedAt: null,
    })
    .onConflictDoNothing()
    .returning({ deliveryId: gitWebhookDelivery.deliveryId });
  if (inserted.length > 0) {
    return true;
  }
  // A stale, unfinished claim of this same delivery id (GitHub keeps the id on a
  // redelivery) is taken over. The update is one row-level statement, so two
  // takeovers at once cannot both win.
  const taken = await db
    .update(gitWebhookDelivery)
    .set({ receivedAt: now })
    .where(
      and(
        eq(gitWebhookDelivery.repoLinkId, bindingId),
        eq(gitWebhookDelivery.deliveryId, deliveryId),
        isNull(gitWebhookDelivery.completedAt),
        lt(
          gitWebhookDelivery.receivedAt,
          new Date(now.getTime() - CLAIM_LEASE_MS)
        )
      )
    )
    .returning({ deliveryId: gitWebhookDelivery.deliveryId });
  return taken.length > 0;
}

// Gives a claim back after a failed apply, so a redelivery runs. Only the lease
// the caller holds is freed: `claimedAt` is the value it passed to
// `claimDelivery`, and a takeover rewrites `received_at`, so a slow failing
// request cannot free the claim of the request that took over. A finished
// delivery is never released.
export async function releaseDelivery(
  bindingId: string,
  deliveryId: string,
  claimedAt: Date
): Promise<void> {
  await db
    .delete(gitWebhookDelivery)
    .where(
      and(
        eq(gitWebhookDelivery.repoLinkId, bindingId),
        eq(gitWebhookDelivery.deliveryId, deliveryId),
        isNull(gitWebhookDelivery.completedAt),
        eq(gitWebhookDelivery.receivedAt, claimedAt)
      )
    );
}

// Records a verified delivery on the binding (`last_delivery_at`) and, when the
// delivery id is given, marks that claim finished. Telemetry like
// api_token.last_used_at: it does not call refreshWorkspace, which would
// broadcast to the workspace on every ignored event.
export async function touchBindingDelivery(
  bindingId: string,
  at: Date,
  deliveryId?: string
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(gitRepositoryLink)
      .set({ lastDeliveryAt: at })
      .where(eq(gitRepositoryLink.id, bindingId));
    if (deliveryId !== undefined) {
      await tx
        .update(gitWebhookDelivery)
        .set({ completedAt: at })
        .where(
          and(
            eq(gitWebhookDelivery.repoLinkId, bindingId),
            eq(gitWebhookDelivery.deliveryId, deliveryId)
          )
        );
    }
  });
}

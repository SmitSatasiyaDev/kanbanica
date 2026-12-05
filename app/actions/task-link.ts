"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { webActor } from "@/lib/services/actor";
import {
  addExternalLink,
  type ExternalLinkView,
  linkTasks,
  removeExternalLink,
  unlinkTasks,
  updateExternalLink,
} from "@/lib/services/task-link-service";
import {
  EXTERNAL_LINK_KINDS,
  type ExternalLinkKind,
  PR_STATES,
  type PrState,
  TASK_LINK_KINDS,
  type TaskLinkKind,
} from "@/lib/task-links";

// The web side of card links. Each action only builds the web actor and hands
// the ids to the link service, which holds every permission and limit rule.
// Blockers keep their own actions (app/actions/task-dependency.ts), so only
// the two card kinds are accepted here.

const INVALID_LINK_ERROR = "Invalid link.";

async function actorFromSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  return session ? webActor(session) : null;
}

// Values from the browser are checked against the lists the database allows,
// so a crafted call gets an error and not a constraint failure.
const isKind = (kind: unknown): kind is TaskLinkKind =>
  (TASK_LINK_KINDS as readonly unknown[]).includes(kind);
const isExternalKind = (kind: unknown): kind is ExternalLinkKind =>
  (EXTERNAL_LINK_KINDS as readonly unknown[]).includes(kind);
const isState = (state: unknown): state is PrState =>
  (PR_STATES as readonly unknown[]).includes(state);
const isOptionalState = (state: unknown) =>
  state === undefined || state === null || isState(state);
// A title is text, or absent; anything else would fail on `.trim()`.
const isOptionalText = (value: unknown) =>
  value === undefined || value === null || typeof value === "string";

export async function addTaskLinkAction(
  taskId: string,
  targetTaskId: string,
  kind: TaskLinkKind
): Promise<{ ok: true } | { error: string }> {
  const actor = await actorFromSession();
  if (!actor) {
    return { error: "Unauthorized" };
  }
  if (!isKind(kind)) {
    return { error: INVALID_LINK_ERROR };
  }
  const res = await linkTasks(actor, { taskId, targetTaskId, type: kind });
  return "error" in res ? { error: res.error } : { ok: true };
}

export async function removeTaskLinkAction(
  taskId: string,
  targetTaskId: string,
  kind: TaskLinkKind
): Promise<{ ok: true } | { error: string }> {
  const actor = await actorFromSession();
  if (!actor) {
    return { error: "Unauthorized" };
  }
  if (!isKind(kind)) {
    return { error: INVALID_LINK_ERROR };
  }
  const res = await unlinkTasks(actor, { taskId, targetTaskId, type: kind });
  return "error" in res ? { error: res.error } : { ok: true };
}

export async function addExternalLinkAction(
  taskId: string,
  input: {
    url: string;
    kind?: ExternalLinkKind;
    title?: string;
    state?: PrState;
  }
): Promise<{ ok: true; link: ExternalLinkView } | { error: string }> {
  const actor = await actorFromSession();
  if (!actor) {
    return { error: "Unauthorized" };
  }
  if (
    typeof input?.url !== "string" ||
    !isOptionalText(input.title) ||
    (input.kind !== undefined && !isExternalKind(input.kind)) ||
    !isOptionalState(input.state)
  ) {
    return { error: INVALID_LINK_ERROR };
  }
  // Field by field, so nothing else a client sends reaches the service.
  const res = await addExternalLink(actor, taskId, {
    url: input.url,
    kind: input.kind,
    title: input.title,
    state: input.state,
  });
  return "error" in res ? { error: res.error } : { ok: true, link: res.link };
}

export async function updateExternalLinkAction(
  linkId: string,
  patch: { title?: string | null; state?: PrState | null }
): Promise<{ ok: true } | { error: string }> {
  const actor = await actorFromSession();
  if (!actor) {
    return { error: "Unauthorized" };
  }
  if (
    !patch ||
    typeof patch !== "object" ||
    !isOptionalState(patch.state) ||
    !isOptionalText(patch.title)
  ) {
    return { error: INVALID_LINK_ERROR };
  }
  const res = await updateExternalLink(actor, linkId, {
    title: patch.title,
    state: patch.state,
  });
  return "error" in res ? { error: res.error } : { ok: true };
}

export async function removeExternalLinkAction(
  taskId: string,
  linkId: string
): Promise<{ ok: true } | { error: string }> {
  const actor = await actorFromSession();
  if (!actor) {
    return { error: "Unauthorized" };
  }
  const res = await removeExternalLink(actor, taskId, { linkId });
  return "error" in res ? { error: res.error } : { ok: true };
}

import { and, asc, eq, inArray } from "drizzle-orm";
import { list, listStatus, space, task } from "@/db/schema";
import { db } from "@/lib/db";
import { extractCardKeys, extractClosingKeys } from "@/lib/git/card-keys";
import type {
  GithubBranchEvent,
  GithubPullRequestEvent,
} from "@/lib/git/github-events";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { WebhookBinding } from "@/lib/services/git-binding-service";
import type { SystemWriter } from "@/lib/services/system-writer";
import { githubWriter } from "@/lib/services/system-writer";
import {
  effectiveTaskSpaceId,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import { upsertExternalLinkRow } from "@/lib/services/task-link-service";
import type { SystemStatusRule } from "@/lib/services/task-service";
import { applySystemStatusChange } from "@/lib/services/task-service";
import { doneStatus, statusIdByRole } from "@/lib/status-landing";
import type { StatusRole, StatusType } from "@/lib/status-templates";
import type { PrState } from "@/lib/task-links";
import { notDeleted } from "@/lib/task-visibility";

// What a verified GitHub event does to cards (Ruling 11). Cards are found by
// card key (KAN-12) in the branch, the title and the body, only inside the
// binding's own workspace. A matched card always gets its links, even when it is
// archived. It moves by status role only when the binding has auto_status on, the
// card is live (not archived, and not in an archived list or project), and its
// current status still allows the move.
//
// Everything here is idempotent. A link is an upsert and a move is guarded by
// the status rule, so an event applied twice (a redelivery after a failed
// answer, or after a lost lease) changes nothing the second time: no second
// activity row, no second notification, no refresh.

type Event = GithubPullRequestEvent | GithubBranchEvent;
type CurrentStatus = { type: StatusType; role: StatusRole | null };

const MAX_LINK_TITLE_CHARS = 200;

// ─── What each trigger may move a card out of ────────────────────────────────

// A status with no role that is OPEN counts as "not started". An unlabeled
// ACTIVE status (a custom "QA", say) is never moved, except by a merge that
// finishes the card. A card never leaves a CLOSED status or waiting_on_owner.

const NOT_STARTED_ROLES: readonly (StatusRole | null)[] = [
  "backlog",
  "todo",
  "on_hold",
];

function isUnlabeledOpen(c: CurrentStatus): boolean {
  return c.role === null && c.type === "OPEN";
}

// A branch was created: start work.
export const canStartFrom: SystemStatusRule = (c) =>
  c.type !== "CLOSED" &&
  (NOT_STARTED_ROLES.includes(c.role) || isUnlabeledOpen(c));

// A pull request is open for review.
export const canReviewFrom: SystemStatusRule = (c) =>
  c.type !== "CLOSED" &&
  (NOT_STARTED_ROLES.includes(c.role) ||
    c.role === "in_progress" ||
    c.role === "blocked" ||
    isUnlabeledOpen(c));

// A pull request that closes the card was merged.
export const canFinishFrom: SystemStatusRule = (c) =>
  c.type !== "CLOSED" && c.role !== "waiting_on_owner";

// ─── Links ───────────────────────────────────────────────────────────────────

function prState(event: GithubPullRequestEvent): PrState {
  if (event.merged) {
    return "merged";
  }
  if (event.closed) {
    return "closed";
  }
  return event.draft ? "draft" : "open";
}

function prLink(event: GithubPullRequestEvent) {
  return {
    kind: "pull_request" as const,
    url: `https://github.com/${event.repoDisplay}/pull/${event.number}`,
    externalId: `${event.repo}#${event.number}`,
    title:
      [...event.title].slice(0, MAX_LINK_TITLE_CHARS).join("").trim() || null,
    state: prState(event),
    // A late `opened` must not take a merged or closed pull request back to
    // open; only a reopen may.
    keepTerminalState: event.action !== "reopened",
  };
}

// Each segment of the branch path is encoded for the URL; `external_id` keeps
// the branch name raw, as the provider's own key.
function branchLink(
  event: { repo: string; repoDisplay: string },
  branch: string
) {
  const path = branch.split("/").map(encodeURIComponent).join("/");
  return {
    kind: "branch" as const,
    url: `https://github.com/${event.repoDisplay}/tree/${path}`,
    externalId: `${event.repo}:${branch}`,
    title: null,
    state: null,
    keepTerminalState: false,
  };
}

// ─── The move a trigger asks for ─────────────────────────────────────────────

type Move = {
  rule: SystemStatusRule;
  trigger: string;
  // Reads the target status of the card's list; null when the list has none.
  target: (listId: string) => Promise<string | null>;
};

const toRole = (role: StatusRole) => (listId: string) =>
  statusIdByRole(db, listId, role);

// The move this event asks for on a card, or null for none. `closing` is true
// when the card's key follows a closing keyword in the pull request body.
function moveFor(event: Event, closing: boolean): Move | null {
  if (event.kind === "branch_created") {
    return {
      rule: canStartFrom,
      trigger: "branch_created",
      target: toRole("in_progress"),
    };
  }
  switch (event.action) {
    case "opened":
    case "reopened":
    case "ready_for_review":
      if (event.draft || event.closed) {
        return null;
      }
      return {
        rule: canReviewFrom,
        trigger: `pull_request_${event.action}`,
        target: toRole("in_review"),
      };
    case "closed":
      // GitHub itself closes issues only for a merge into the default branch.
      if (
        !(
          event.merged &&
          closing &&
          event.baseRef !== null &&
          event.baseRef === event.defaultBranch
        )
      ) {
        return null;
      }
      return {
        rule: canFinishFrom,
        trigger: "pull_request_merged",
        // `done`, else the first CLOSED status that is not `cancelled`: a merge
        // never files a card as cancelled, and a list with only that gets no move.
        target: async (listId) =>
          (await doneStatus(db, listId, { excludeCancelled: true }))?.id ??
          null,
      };
    default:
      // edited and converted_to_draft change a link, never a status.
      return null;
  }
}

// ─── Applying an event ───────────────────────────────────────────────────────

type Card = {
  id: string;
  seqNumber: number;
  listId: string | null;
  spaceId: string | null;
  statusId: string | null;
  isArchived: boolean;
  // Null when the card has no list or no project row to read.
  listArchived: boolean | null;
  spaceArchived: boolean | null;
  statusType: StatusType | null;
  statusRole: StatusRole | null;
};

// The cards behind these keys, in this workspace only, oldest first. When two
// cards share a number the oldest wins, one card per key.
async function findCards(workspaceId: string, keys: number[]): Promise<Card[]> {
  const rows = await db
    .select({
      id: task.id,
      seqNumber: task.seqNumber,
      listId: task.listId,
      spaceId: effectiveTaskSpaceId,
      statusId: task.statusId,
      isArchived: task.isArchived,
      listArchived: list.isArchived,
      spaceArchived: space.isArchived,
      statusType: listStatus.type,
      statusRole: listStatus.role,
    })
    .from(task)
    .leftJoin(list, eq(task.listId, list.id))
    .leftJoin(space, eq(space.id, effectiveTaskSpaceId))
    .leftJoin(listStatus, eq(listStatus.id, task.statusId))
    .where(
      and(
        eq(task.workspaceId, workspaceId),
        inArray(task.seqNumber, keys),
        notDeleted()
      )
    )
    .orderBy(asc(task.createdAt), asc(task.id));
  const bySeq = new Map<number, Card>();
  for (const row of rows) {
    if (!bySeq.has(row.seqNumber)) {
      bySeq.set(row.seqNumber, row);
    }
  }
  // In key order, so a pull request that names several cards is applied in the
  // order its text names them.
  return keys.flatMap((key) => bySeq.get(key) ?? []);
}

async function moveCard(
  binding: WebhookBinding,
  card: Card,
  move: Move,
  writer: SystemWriter,
  ref: string
): Promise<boolean> {
  if (
    !binding.autoStatus ||
    // Web writes into an archived list or project are refused, so a merged pull
    // request leaves such a card where it is (its links are still recorded).
    card.isArchived ||
    card.listArchived ||
    card.spaceArchived ||
    !card.listId ||
    !card.statusId ||
    !card.statusType ||
    // Cheap check on what was read; the status service checks again under the
    // row lock.
    !move.rule({ type: card.statusType, role: card.statusRole })
  ) {
    return false;
  }
  const target = await move.target(card.listId);
  if (!target || target === card.statusId) {
    return false;
  }
  const result = await applySystemStatusChange({
    taskId: card.id,
    workspaceId: binding.workspaceId,
    statusId: target,
    writer,
    extraMeta: { trigger: move.trigger, ref },
    allowFrom: move.rule,
  });
  return result.changed;
}

// Applies one parsed event of the binding's repository. Returns the ids of the
// cards that changed; each is refreshed once. A failure throws: the receiver
// gives the delivery claim back, and a redelivery runs the same steps again.
export async function applyGithubEvent(
  binding: WebhookBinding,
  event: Event,
  deliveryId: string
): Promise<{ changedTaskIds: string[] }> {
  const prefix = binding.cardKeyPrefix;
  if (!prefix) {
    return { changedTaskIds: [] };
  }
  const isPr = event.kind === "pull_request";
  const keys = extractCardKeys(
    prefix,
    isPr ? [event.headRef, event.title, event.body] : [event.branch]
  );
  if (keys.length === 0) {
    return { changedTaskIds: [] };
  }
  const closingKeys = new Set(
    isPr ? extractClosingKeys(prefix, event.body) : []
  );

  const cards = await findCards(binding.workspaceId, keys);
  const writer = githubWriter(deliveryId);
  const ref = isPr
    ? `${event.repoDisplay}#${event.number}`
    : `${event.repoDisplay}:${event.branch}`;

  const changed: Card[] = [];
  for (const card of cards) {
    let didChange = false;
    // A late open or draft event after a merge or close: the link kept its
    // state, so the event does nothing to this card, its status included.
    let stale = false;
    const links = isPr
      ? [
          prLink(event),
          ...(event.forkHead ? [] : [branchLink(event, event.headRef)]),
        ]
      : [branchLink(event, event.branch)];
    for (const link of links) {
      const res = await upsertExternalLinkRow(
        {
          taskId: card.id,
          workspaceId: binding.workspaceId,
          provider: "github",
          ...link,
        },
        writer
      );
      didChange = didChange || res.changed;
      stale = stale || res.stateKept;
    }
    const move = stale ? null : moveFor(event, closingKeys.has(card.seqNumber));
    if (move && (await moveCard(binding, card, move, writer, ref))) {
      didChange = true;
    }
    if (didChange) {
      changed.push(card);
    }
  }

  // Everything is committed. A refresh that fails (the broadcast is best
  // effort) must not fail the delivery or skip the cards after it.
  for (const card of changed) {
    try {
      await refreshWorkspace(
        binding.workspaceId,
        card.spaceId
          ? taskRevalidatePaths({
              workspaceId: binding.workspaceId,
              spaceId: card.spaceId,
              listId: card.listId,
            })
          : undefined,
        { taskId: card.id }
      );
    } catch (error) {
      console.error(
        "[github] refresh failed:",
        error instanceof Error ? error.name : "unknown"
      );
    }
  }
  return { changedTaskIds: changed.map((c) => c.id) };
}
